import type { ApprovalDecision, Prisma, QaInspectionResult, QualityOrderReworkTrigger } from "@prisma/client";
import * as qaResourceService from "./qaResourceService";
import * as qualityOrderMerchandiserAssignmentHistoryRepository from "../repositories/qualityOrderMerchandiserAssignmentHistoryRepository";
import * as qualityOrderRepository from "../repositories/qualityOrderRepository";
import * as qualityOrderUpdateRepository from "../repositories/qualityOrderUpdateRepository";
import * as shippingRepository from "../repositories/shippingRepository";
import * as userRepository from "../repositories/userRepository";
import { prisma } from "../repositories/prismaClient";
import { isPastOrPresentBusinessDate } from "./businessClock";
import * as notificationService from "./notificationService";
import { attachmentStorage, isAllowedAttachmentExtension, MAX_ATTACHMENT_SIZE_BYTES } from "./storage";
import type { Actor } from "./tokenService";
import * as visibility from "./visibility";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";

const MAX_UPDATE_BODY_LENGTH = 5000;

/**
 * ADR 0020: Stage 6 (Quality Order). Ownership is read through
 * `QualityOrder.assignedMerchandiserId`, *not* a join through `ProtoWork` -
 * see the ADR's point 4 for the gap this fixes (a Merchandiser deactivated
 * after their Proto Work completed would otherwise strand an open Quality
 * Order with no safety net). Mirrors `protoWorkService.
 * assertIsAssignedMerchandiser` exactly, just against this entity's own
 * column.
 */
function assertIsAssignedMerchandiser(actor: Actor, qualityOrder: { assignedMerchandiserId: string | null }) {
  if (
    actor.role === "MERCHANDISER" &&
    qualityOrder.assignedMerchandiserId !== null &&
    qualityOrder.assignedMerchandiserId !== actor.id
  ) {
    throw new ForbiddenError("Only the Merchandiser assigned to this Quality Order may do that");
  }
}

interface AttachmentLike {
  qualityOrderRound: number | null;
}

interface ReviewHistoryLike {
  roundNumber: number;
}

interface QualityOrderLike {
  currentRound: number;
  attachments: AttachmentLike[];
  reviewHistory: ReviewHistoryLike[];
}

// Partitions the flat `attachments` list (every round's inspection report
// files, all fetched in one query - see qualityOrderRepository's own
// comment) by round: the current round's own files travel at the top
// level, and each past round's own files travel on its own `reviewHistory`
// entry. No file is ever moved or duplicated at rest - this is purely a
// response-shaping step.
function shapeQualityOrder<T extends QualityOrderLike>(
  qualityOrder: T,
): Omit<T, "attachments" | "reviewHistory"> & {
  attachments: T["attachments"];
  reviewHistory: (T["reviewHistory"][number] & { attachments: T["attachments"] })[];
} {
  const { attachments, reviewHistory, ...rest } = qualityOrder;
  return {
    ...rest,
    attachments: attachments.filter((a) => a.qualityOrderRound === qualityOrder.currentRound),
    reviewHistory: reviewHistory.map((entry) => ({
      ...entry,
      attachments: attachments.filter((a) => a.qualityOrderRound === entry.roundNumber),
    })),
  } as ReturnType<typeof shapeQualityOrder<T>>;
}

// ADR 0015, Stage 5's own precedent (point 9): layer A only - no further
// stage-level restriction of its own.
export async function listQualityOrders(actor: Actor, projectId?: string) {
  const visibleIds = await visibility.visibleProjectIds(actor);
  const where: Prisma.QualityOrderWhereInput = {};
  if (projectId) {
    if (visibleIds !== null && !visibleIds.includes(projectId)) {
      return [];
    }
    where.projectId = projectId;
  } else if (visibleIds !== null) {
    where.projectId = { in: visibleIds };
  }
  const rows = await qualityOrderRepository.findMany(where);
  return rows.map(shapeQualityOrder);
}

export async function getQualityOrder(actor: Actor, id: string) {
  const qualityOrder = await qualityOrderRepository.findById(id);
  if (!qualityOrder) {
    throw new NotFoundError(`Quality Order ${id} not found`);
  }
  await visibility.assertProjectVisible(actor, qualityOrder.projectId);
  return shapeQualityOrder(qualityOrder);
}

type QualityOrderRow = NonNullable<Awaited<ReturnType<typeof qualityOrderRepository.lockById>>>;

// ADR 0020 point 2b: closes `row`'s current round into REWORK, in one
// transaction with the caller - archives every per-round field `row`
// already holds into a new `QualityOrderReviewHistory` row (so nothing a
// reset is about to clear is ever lost, even a decision that was APPROVED
// and is being superseded by the other party's rejection), then resets the
// live row for the next round. The caller always re-reads `row` fresh from
// `tx` immediately before calling this, so it reflects whatever write (a
// FAIL inspection result, a rejection) is actually being archived.
async function closeRoundIntoRework(
  tx: Prisma.TransactionClient,
  row: QualityOrderRow,
  trigger: { trigger: QualityOrderReworkTrigger; reason: string | null; closedById: string },
) {
  await qualityOrderRepository.createReviewHistoryEntry(
    {
      qualityOrder: { connect: { id: row.id } },
      roundNumber: row.currentRound,
      ...(row.qaResourceId ? { qaResource: { connect: { id: row.qaResourceId } } } : {}),
      qaResourceAssignedAt: row.qaResourceAssignedAt,
      ...(row.qaResourceAssignedById ? { qaResourceAssignedBy: { connect: { id: row.qaResourceAssignedById } } } : {}),
      inspectionResult: row.inspectionResult,
      inspectionNotes: row.inspectionNotes,
      inspectionEnteredAt: row.inspectionEnteredAt,
      ...(row.inspectionEnteredById ? { inspectionEnteredBy: { connect: { id: row.inspectionEnteredById } } } : {}),
      submittedAt: row.submittedAt,
      ...(row.submittedById ? { submittedBy: { connect: { id: row.submittedById } } } : {}),
      productDesignerDecision: row.productDesignerDecision,
      productDesignerDecidedAt: row.productDesignerDecidedAt,
      ...(row.productDesignerDecidedById
        ? { productDesignerDecidedBy: { connect: { id: row.productDesignerDecidedById } } }
        : {}),
      productDesignerNotes: row.productDesignerNotes,
      pmoDecision: row.pmoDecision,
      pmoDecidedAt: row.pmoDecidedAt,
      ...(row.pmoDecidedById ? { pmoDecidedBy: { connect: { id: row.pmoDecidedById } } } : {}),
      pmoNotes: row.pmoNotes,
      reworkExpectedReinspectionDate: row.reworkExpectedReinspectionDate,
      reworkTrigger: trigger.trigger,
      reworkReason: trigger.reason,
      reworkClosedBy: { connect: { id: trigger.closedById } },
    },
    tx,
  );

  await qualityOrderRepository.resetForRework(row.id, row.currentRound + 1, tx);
}

// ---------------------------------------------------------------------------
// Step 25: assign/reassign the QA resource.
// ---------------------------------------------------------------------------

export interface AssignQaResourceInput {
  qaResourceId: string;
}

export async function assignQaResource(actor: Actor, qualityOrderId: string, input: AssignQaResourceInput) {
  const scope = await qualityOrderRepository.findScopeById(qualityOrderId);
  if (!scope) {
    throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
  }
  await visibility.assertProjectVisible(actor, scope.projectId);
  await visibility.assertProjectActive(scope.projectId);

  await qaResourceService.requireActiveQaResource(input.qaResourceId);

  const updated = await prisma.$transaction(async (tx) => {
    const qualityOrder = await qualityOrderRepository.lockById(qualityOrderId, tx);
    if (!qualityOrder) {
      throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
    }
    assertIsAssignedMerchandiser(actor, qualityOrder);
    if (qualityOrder.status === "SUBMITTED" || qualityOrder.status === "APPROVED") {
      throw new ConflictError(`Quality Order ${qualityOrder.code} can no longer have its QA resource changed`);
    }

    await qualityOrderRepository.assignQaResource(
      qualityOrderId,
      { qaResourceId: input.qaResourceId, assignedById: actor.id },
      tx,
    );

    return qualityOrderRepository.findById(qualityOrderId, tx);
  });

  return shapeQualityOrder(updated!);
}

// ---------------------------------------------------------------------------
// Step 26: enter the inspection result (outcome + notes + report files).
// ---------------------------------------------------------------------------

export interface UploadedFile {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface EnterInspectionResultInput {
  outcome: QaInspectionResult;
  notes?: string;
  files: UploadedFile[];
}

function validateReportFiles(files: UploadedFile[]) {
  for (const file of files) {
    if (!isAllowedAttachmentExtension(file.originalName)) {
      throw new ValidationError(`${file.originalName} has a file type that is not allowed`);
    }
    if (file.sizeBytes > MAX_ATTACHMENT_SIZE_BYTES) {
      throw new ValidationError(`${file.originalName} exceeds the maximum upload size`);
    }
  }
}

interface SavedFile {
  storageKey: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

// Saved to storage *before* the transaction, same reasoning as every other
// file upload in this codebase (techPackService, protoRequestService) - a
// transaction should only ever do DB work. No file is required (the SOP's
// §10 step 26 just says "quality results", with no enumerated attachment
// requirement) - zero files is valid.
async function saveReportFiles(files: UploadedFile[]): Promise<SavedFile[]> {
  const saved: SavedFile[] = [];
  try {
    for (const file of files) {
      const { storageKey } = await attachmentStorage.save({ buffer: file.buffer, suggestedName: file.originalName });
      saved.push({ storageKey, originalName: file.originalName, mimeType: file.mimeType, sizeBytes: file.sizeBytes });
    }
    return saved;
  } catch (err) {
    await deleteSavedReportFiles(saved);
    throw err;
  }
}

async function deleteSavedReportFiles(saved: SavedFile[]) {
  await Promise.allSettled(saved.map((file) => attachmentStorage.delete(file.storageKey)));
}

export async function enterInspectionResult(
  actor: Actor,
  qualityOrderId: string,
  input: EnterInspectionResultInput,
) {
  const scope = await qualityOrderRepository.findScopeById(qualityOrderId);
  if (!scope) {
    throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
  }
  await visibility.assertProjectVisible(actor, scope.projectId);
  await visibility.assertProjectActive(scope.projectId);

  validateReportFiles(input.files);
  const saved = await saveReportFiles(input.files);

  try {
    await prisma.$transaction(async (tx) => {
      const qualityOrder = await qualityOrderRepository.lockById(qualityOrderId, tx);
      if (!qualityOrder) {
        throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
      }
      assertIsAssignedMerchandiser(actor, qualityOrder);
      if (
        qualityOrder.status !== "AWAITING_QA" &&
        qualityOrder.status !== "INSPECTED" &&
        qualityOrder.status !== "REWORK"
      ) {
        throw new ConflictError(`Quality Order ${qualityOrder.code} can no longer have its inspection result changed`);
      }
      if (!qualityOrder.qaResourceId) {
        throw new ValidationError("A QA resource must be assigned before entering an inspection result");
      }

      await qualityOrderRepository.setInspectionResult(
        qualityOrderId,
        { outcome: input.outcome, notes: input.notes, enteredById: actor.id },
        tx,
      );

      for (const file of saved) {
        await tx.attachment.create({
          data: {
            storageKey: file.storageKey,
            originalName: file.originalName,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            uploadedBy: { connect: { id: actor.id } },
            qualityOrder: { connect: { id: qualityOrderId } },
            qualityOrderRound: qualityOrder.currentRound,
          },
        });
      }

      // ADR 0020 point 2a: FAIL cannot be submitted, enforced structurally -
      // this moves straight to REWORK, so `submit` never has a reachable
      // state to be called from with a FAIL on the row.
      if (input.outcome === "FAIL") {
        const afterInspection = await tx.qualityOrder.findUnique({ where: { id: qualityOrderId } });
        await closeRoundIntoRework(tx, afterInspection!, {
          trigger: "INSPECTION_FAILED",
          reason: null,
          closedById: actor.id,
        });
      }
    });
  } catch (err) {
    await deleteSavedReportFiles(saved);
    throw err;
  }

  return getQualityOrder(actor, qualityOrderId);
}

// ---------------------------------------------------------------------------
// Step 27: submit for dual sign-off.
// ---------------------------------------------------------------------------

export async function submitQualityOrder(actor: Actor, qualityOrderId: string) {
  const scope = await qualityOrderRepository.findScopeById(qualityOrderId);
  if (!scope) {
    throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
  }
  await visibility.assertProjectVisible(actor, scope.projectId);
  await visibility.assertProjectActive(scope.projectId);

  const updated = await prisma.$transaction(async (tx) => {
    const qualityOrder = await qualityOrderRepository.lockById(qualityOrderId, tx);
    if (!qualityOrder) {
      throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
    }
    assertIsAssignedMerchandiser(actor, qualityOrder);
    if (qualityOrder.status !== "INSPECTED") {
      throw new ConflictError(
        `Quality Order ${qualityOrder.code} must have a PASS inspection result recorded before it can be submitted`,
      );
    }

    await qualityOrderRepository.submit(qualityOrderId, actor.id, tx);
    await notificationService.notifyQualityOrderSubmitted(tx, actor, qualityOrderId, qualityOrder.code, qualityOrder.projectId);

    return qualityOrderRepository.findById(qualityOrderId, tx);
  });

  return shapeQualityOrder(updated!);
}

// ---------------------------------------------------------------------------
// Dual sign-off (§13) - exactly PRODUCT_DESIGNER or PMO, no ADMIN carve-out
// (ADR 0009's reasoning, enforced at the route, not re-checked here - same
// shape as techPackDecisionService).
// ---------------------------------------------------------------------------

export interface DecideQualityOrderInput {
  decision: ApprovalDecision;
  notes?: string;
}

export async function decide(actor: Actor, qualityOrderId: string, input: DecideQualityOrderInput) {
  const role = actor.role as "PRODUCT_DESIGNER" | "PMO";

  if (input.decision === "REJECTED" && (input.notes === undefined || input.notes.trim() === "")) {
    throw new ValidationError("notes is required when rejecting");
  }

  const scope = await qualityOrderRepository.findScopeById(qualityOrderId);
  if (!scope) {
    throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
  }
  await visibility.assertProjectVisible(actor, scope.projectId);
  await visibility.assertProjectActive(scope.projectId);

  const updated = await prisma.$transaction(async (tx) => {
    const qualityOrder = await qualityOrderRepository.lockById(qualityOrderId, tx);
    if (!qualityOrder) {
      throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
    }
    if (qualityOrder.status !== "SUBMITTED") {
      throw new ConflictError(`Quality Order ${qualityOrder.code} is not awaiting decision`);
    }
    const alreadyDecided =
      role === "PRODUCT_DESIGNER" ? qualityOrder.productDesignerDecision !== null : qualityOrder.pmoDecision !== null;
    if (alreadyDecided) {
      throw new ConflictError(
        `${role === "PRODUCT_DESIGNER" ? "Product Designer" : "PMO"} has already decided Quality Order ${qualityOrder.code}`,
      );
    }

    await qualityOrderRepository.decide(
      qualityOrderId,
      role,
      { decision: input.decision, decidedById: actor.id, notes: input.notes },
      tx,
    );

    if (input.decision === "REJECTED") {
      const afterDecision = await tx.qualityOrder.findUnique({ where: { id: qualityOrderId } });
      await closeRoundIntoRework(tx, afterDecision!, {
        trigger: role === "PRODUCT_DESIGNER" ? "PRODUCT_DESIGNER_REJECTED" : "PMO_REJECTED",
        reason: input.notes ?? null,
        closedById: actor.id,
      });
      await notificationService.notifyQualityOrderRework(
        tx,
        actor,
        qualityOrderId,
        qualityOrder.code,
        qualityOrder.assignedMerchandiserId!,
      );
    } else {
      const otherAlreadyApproved =
        role === "PRODUCT_DESIGNER"
          ? qualityOrder.pmoDecision === "APPROVED"
          : qualityOrder.productDesignerDecision === "APPROVED";
      if (otherAlreadyApproved) {
        await qualityOrderRepository.markApproved(qualityOrderId, tx);
        await shippingRepository.create(
          { project: { connect: { id: qualityOrder.projectId } }, qualityOrder: { connect: { id: qualityOrderId } } },
          tx,
        );
        await notificationService.notifyQualityOrderApproved(
          tx,
          actor,
          qualityOrderId,
          qualityOrder.code,
          qualityOrder.assignedMerchandiserId!,
        );
      }
    }

    return qualityOrderRepository.findById(qualityOrderId, tx);
  });

  return shapeQualityOrder(updated!);
}

// ---------------------------------------------------------------------------
// Rework (ADR 0020 point 2b, SOP silent): the re-inspection date and the
// chat/update log the assigned Merchandiser uses while in REWORK.
// ---------------------------------------------------------------------------

export interface SetReinspectionDateInput {
  reinspectionDate: Date;
}

export async function setReworkReinspectionDate(
  actor: Actor,
  qualityOrderId: string,
  input: SetReinspectionDateInput,
) {
  const scope = await qualityOrderRepository.findScopeById(qualityOrderId);
  if (!scope) {
    throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
  }
  await visibility.assertProjectVisible(actor, scope.projectId);
  await visibility.assertProjectActive(scope.projectId);

  // U4 (ADR 0015): the one check that actually matters - reused, not
  // reimplemented.
  if (isPastOrPresentBusinessDate(input.reinspectionDate)) {
    throw new ValidationError("reinspectionDate must be a future date");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const qualityOrder = await qualityOrderRepository.lockById(qualityOrderId, tx);
    if (!qualityOrder) {
      throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
    }
    assertIsAssignedMerchandiser(actor, qualityOrder);
    if (qualityOrder.status !== "REWORK") {
      throw new ConflictError(`Quality Order ${qualityOrder.code} is not in rework`);
    }

    await qualityOrderRepository.setReworkReinspectionDate(qualityOrderId, input.reinspectionDate, tx);

    return qualityOrderRepository.findById(qualityOrderId, tx);
  });

  return shapeQualityOrder(updated!);
}

export interface AddQualityOrderUpdateInput {
  body: string;
}

// Step 21's Stage 6 analogue - no notification either way (not in the
// recipient table), so no transaction is needed here.
export async function addUpdate(actor: Actor, qualityOrderId: string, input: AddQualityOrderUpdateInput) {
  const scope = await qualityOrderRepository.findScopeById(qualityOrderId);
  if (!scope) {
    throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
  }
  await visibility.assertProjectVisible(actor, scope.projectId);
  await visibility.assertProjectActive(scope.projectId);
  assertIsAssignedMerchandiser(actor, scope);
  if (scope.status === "APPROVED") {
    throw new ConflictError(`Quality Order ${qualityOrderId} is already approved`);
  }

  const body = input.body.trim();
  if (body === "") {
    throw new ValidationError("body is required and must be a non-empty string");
  }
  if (body.length > MAX_UPDATE_BODY_LENGTH) {
    throw new ValidationError(`body must be at most ${MAX_UPDATE_BODY_LENGTH} characters`);
  }

  await qualityOrderUpdateRepository.create({
    qualityOrder: { connect: { id: qualityOrderId } },
    author: { connect: { id: actor.id } },
    body,
  });

  return getQualityOrder(actor, qualityOrderId);
}

// ---------------------------------------------------------------------------
// ADR 0020 point 4: PMO's reassign-merchandiser - fixes the gap where a
// Merchandiser deactivated after their Proto Work completed would otherwise
// leave an open Quality Order/Shipping with nobody who can act on it.
// ---------------------------------------------------------------------------

export interface ReassignQualityOrderMerchandiserInput {
  merchandiserId: string;
}

// PMO or ADMIN - same carve-in as ProtoWork's own assign/reassign (ADR
// 0015 point 10: this is PMO's single-party operational action). No status
// restriction - reassignment has to work even after APPROVED, while
// Shipping is still incomplete.
export async function reassignMerchandiser(
  actor: Actor,
  qualityOrderId: string,
  input: ReassignQualityOrderMerchandiserInput,
) {
  const scope = await qualityOrderRepository.findScopeById(qualityOrderId);
  if (!scope) {
    throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
  }
  await visibility.assertProjectVisible(actor, scope.projectId);
  await visibility.assertProjectActive(scope.projectId);

  const target = await userRepository.findSafeById(input.merchandiserId);
  if (!target) {
    throw new NotFoundError(`User ${input.merchandiserId} not found`);
  }
  if (!target.isActive) {
    throw new ValidationError("Only an active user can be assigned to a Quality Order");
  }
  if (target.role !== "MERCHANDISER") {
    throw new ValidationError("Only a MERCHANDISER may be assigned to a Quality Order");
  }
  if (!(await visibility.isProjectMember(scope.projectId, input.merchandiserId))) {
    throw new ValidationError(`${target.name} must be a member of this Project before being assigned`);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const qualityOrder = await qualityOrderRepository.lockById(qualityOrderId, tx);
    if (!qualityOrder) {
      throw new NotFoundError(`Quality Order ${qualityOrderId} not found`);
    }

    await qualityOrderRepository.reassignMerchandiser(
      qualityOrderId,
      { merchandiserId: input.merchandiserId, reassignedById: actor.id },
      tx,
    );
    await qualityOrderMerchandiserAssignmentHistoryRepository.create(
      {
        qualityOrder: { connect: { id: qualityOrderId } },
        merchandiser: { connect: { id: input.merchandiserId } },
        reassignedBy: { connect: { id: actor.id } },
      },
      tx,
    );

    return qualityOrderRepository.findById(qualityOrderId, tx);
  });

  return shapeQualityOrder(updated!);
}
