import type { ApprovalDecision, Prisma, QaInspectionResult, QualityOrderReworkTrigger } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";
import { safeUserSelect } from "./selects";

// ADR 0020: Stage 6's output - one row per completed ProtoWork (point 5,
// Bulk-readiness: exactly one of protoWorkId/a future bulkWorkId is ever
// set). `attachments` carries every round's inspection report file(s) -
// the service partitions them by `qualityOrderRound` into the current
// round's own list and each `reviewHistory` entry's own list, rather than
// this include trying to express a self-referential filter Prisma has no
// syntax for.
const include = {
  project: { select: { id: true, code: true, name: true } },
  protoWork: { select: { id: true, code: true } },
  assignedMerchandiser: { select: safeUserSelect },
  merchandiserAssignedBy: { select: safeUserSelect },
  qaResource: true,
  qaResourceAssignedBy: { select: safeUserSelect },
  inspectionEnteredBy: { select: safeUserSelect },
  submittedBy: { select: safeUserSelect },
  productDesignerDecidedBy: { select: safeUserSelect },
  pmoDecidedBy: { select: safeUserSelect },
  attachments: {
    include: { uploadedBy: { select: safeUserSelect } },
    orderBy: { uploadedAt: "asc" },
  },
  updates: {
    include: { author: { select: safeUserSelect } },
    orderBy: { createdAt: "asc" },
  },
  reviewHistory: {
    include: {
      qaResource: true,
      qaResourceAssignedBy: { select: safeUserSelect },
      inspectionEnteredBy: { select: safeUserSelect },
      submittedBy: { select: safeUserSelect },
      productDesignerDecidedBy: { select: safeUserSelect },
      pmoDecidedBy: { select: safeUserSelect },
      reworkClosedBy: { select: safeUserSelect },
    },
    orderBy: { roundNumber: "desc" },
  },
  shipping: { include: { completedBy: { select: safeUserSelect } } },
} satisfies Prisma.QualityOrderInclude;

export function findMany(where: Prisma.QualityOrderWhereInput = {}, db: Db = prisma) {
  return db.qualityOrder.findMany({ where, include, orderBy: { createdAt: "desc" } });
}

export function findById(id: string, db: Db = prisma) {
  return db.qualityOrder.findUnique({ where: { id }, include });
}

// A narrow select for layer A's visibility pre-check (ADR 0013), same role
// protoWorkRepository.findScopeById plays for Proto Work.
export function findScopeById(id: string, db: Db = prisma) {
  return db.qualityOrder.findUnique({
    where: { id },
    select: { projectId: true, assignedMerchandiserId: true, status: true },
  });
}

// Created inside protoWorkService.completeProtoWork's own transaction.
export function create(data: Prisma.QualityOrderCreateInput, db: Db = prisma) {
  return db.qualityOrder.create({ data, include });
}

// Locks the row for the life of the enclosing transaction - every write
// below reads the bare scalar row through this, same raw-query pattern as
// protoWorkRepository.lockById.
export async function lockById(id: string, tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM quality_orders WHERE id = ${id} FOR UPDATE`;
  return tx.qualityOrder.findUnique({ where: { id } });
}

// Step 25 - reassignable any time before SUBMITTED/APPROVED (service's own
// check); not reset at the REWORK boundary (ADR 0020 point 2b).
export function assignQaResource(
  id: string,
  data: { qaResourceId: string; assignedById: string },
  db: Db = prisma,
) {
  return db.qualityOrder.update({
    where: { id },
    data: {
      qaResource: { connect: { id: data.qaResourceId } },
      qaResourceAssignedAt: new Date(),
      qaResourceAssignedBy: { connect: { id: data.assignedById } },
    },
    include,
  });
}

// Step 26 - always lands on INSPECTED; the service immediately follows a
// FAIL outcome with `resetForRework` in the same transaction (ADR 0020
// point 2a: this is exactly why `submit` can never be called on a FAIL -
// it's reachable from INSPECTED only for the instant before that second
// call lands, never observable outside the transaction).
export function setInspectionResult(
  id: string,
  data: { outcome: QaInspectionResult; notes?: string; enteredById: string },
  db: Db = prisma,
) {
  return db.qualityOrder.update({
    where: { id },
    data: {
      inspectionResult: data.outcome,
      inspectionNotes: data.notes,
      inspectionEnteredAt: new Date(),
      inspectionEnteredBy: { connect: { id: data.enteredById } },
      status: "INSPECTED",
    },
  });
}

// Step 27.
export function submit(id: string, submittedById: string, db: Db = prisma) {
  return db.qualityOrder.update({
    where: { id },
    data: { submittedAt: new Date(), submittedBy: { connect: { id: submittedById } }, status: "SUBMITTED" },
  });
}

// The SOP's required dual sign-off (§13) - fills exactly one of the two
// decision slots, chosen by the caller's own role; status is unchanged
// here (the service decides REWORK/APPROVED transitions separately).
export function decide(
  id: string,
  role: "PRODUCT_DESIGNER" | "PMO",
  data: { decision: ApprovalDecision; decidedById: string; notes?: string },
  db: Db = prisma,
) {
  const base =
    role === "PRODUCT_DESIGNER"
      ? {
          productDesignerDecision: data.decision,
          productDesignerDecidedAt: new Date(),
          productDesignerDecidedBy: { connect: { id: data.decidedById } },
          productDesignerNotes: data.notes,
        }
      : {
          pmoDecision: data.decision,
          pmoDecidedAt: new Date(),
          pmoDecidedBy: { connect: { id: data.decidedById } },
          pmoNotes: data.notes,
        };
  return db.qualityOrder.update({ where: { id }, data: base });
}

// ADR 0020 point 2b: closes the current round into REWORK - clears every
// per-round field *except* qaResourceId/AssignedAt/ById (re-inspection
// defaults to the same QA resource, freely reassignable) and increments
// `currentRound`. The caller writes the matching `QualityOrderReviewHistory`
// snapshot *before* calling this, from the values it already holds from its
// own `lockById` read - this never re-reads the row itself, so there's no
// risk of racing its own reset.
export function resetForRework(id: string, nextRound: number, db: Db = prisma) {
  return db.qualityOrder.update({
    where: { id },
    data: {
      status: "REWORK",
      currentRound: nextRound,
      inspectionResult: null,
      inspectionNotes: null,
      inspectionEnteredAt: null,
      inspectionEnteredById: null,
      submittedAt: null,
      submittedById: null,
      productDesignerDecision: null,
      productDesignerDecidedAt: null,
      productDesignerDecidedById: null,
      productDesignerNotes: null,
      pmoDecision: null,
      pmoDecidedAt: null,
      pmoDecidedById: null,
      pmoNotes: null,
      // The caller has already snapshotted whatever value this held into
      // the history row it writes immediately before calling this - clear
      // it here so a stale date from the round that just closed doesn't
      // linger into the next one.
      reworkExpectedReinspectionDate: null,
    },
  });
}

export function setReworkReinspectionDate(id: string, date: Date, db: Db = prisma) {
  return db.qualityOrder.update({ where: { id }, data: { reworkExpectedReinspectionDate: date } });
}

// Terminal - set the instant both decisions read APPROVED; the caller
// creates `Shipping` in the same transaction right after this.
export function markApproved(id: string, db: Db = prisma) {
  return db.qualityOrder.update({ where: { id }, data: { completedAt: new Date(), status: "APPROVED" } });
}

// ADR 0020 point 4: Stage 6's own merchandiser assignment, independent of
// ProtoWork's. Seeded (value only) at `create` time - this is the explicit
// PMO reassignment path, which also stamps who/when for the first time.
export function reassignMerchandiser(
  id: string,
  data: { merchandiserId: string; reassignedById: string },
  db: Db = prisma,
) {
  return db.qualityOrder.update({
    where: { id },
    data: {
      assignedMerchandiser: { connect: { id: data.merchandiserId } },
      merchandiserAssignedAt: new Date(),
      merchandiserAssignedBy: { connect: { id: data.reassignedById } },
    },
    include,
  });
}

// ADR 0020 (N6-equivalent): a QaResourceMaster may be hard-deleted only if
// zero QualityOrder rows ever reference it.
export function existsForQaResource(qaResourceId: string, db: Db = prisma) {
  return db.qualityOrder
    .findFirst({ where: { qaResourceId }, select: { id: true } })
    .then((row) => row !== null);
}

// "Still open" - not APPROVED yet, or APPROVED but its Shipping isn't
// completed yet (QualityOrder.status is terminal at APPROVED, so "is there
// still open work here" has to look one hop further once that's reached).
// Shared by the Project-cancel guard, the force-deactivation consequence
// computation, and the REASSIGN_MERCHANDISER task query below.
const openWhere: Prisma.QualityOrderWhereInput = {
  OR: [{ status: { not: "APPROVED" } }, { status: "APPROVED", shipping: { completedAt: null } }],
};

// ADR 0018 (D1)'s Project-cancel guard, extended (ADR 0020): an open
// Quality Order is exactly the kind of external commitment (a QA inspector
// engaged, a shipment about to be booked) that guard already exists to
// protect - a cancelled Project's freeze (assertProjectActive) would
// otherwise silently strand it mid-flight.
export function findManyOpenByProject(projectId: string, db: Db = prisma) {
  return db.qualityOrder.findMany({
    where: { projectId, ...openWhere },
    select: { id: true, code: true },
  });
}

// ADR 0020 point 4: every open Quality Order (or incomplete-Shipping one)
// assigned to this user, system-wide - the Stage-6 analogue of
// protoWorkRepository.findManyAssignedTo, read through QualityOrder's own
// assignedMerchandiserId, not ProtoWork's.
export function findManyAssignedTo(merchandiserId: string, projectIds: string[] | null, db: Db = prisma) {
  return db.qualityOrder.findMany({
    where: {
      assignedMerchandiserId: merchandiserId,
      ...openWhere,
      ...(projectIds !== null ? { projectId: { in: projectIds } } : {}),
    },
    select: { id: true, code: true, projectId: true },
  });
}

// ADR 0020 point 4: PMO's/ADMIN's live-computed REASSIGN_MERCHANDISER task -
// an open Quality Order whose assigned Merchandiser has since been
// deactivated. No new state to write anywhere for this - see the ADR.
export function findManyNeedingMerchandiserReassignment(projectIds: string[] | null, db: Db = prisma) {
  return db.qualityOrder.findMany({
    where: {
      ...openWhere,
      assignedMerchandiser: { isActive: false },
      ...(projectIds !== null ? { projectId: { in: projectIds } } : {}),
    },
    select: { id: true, code: true, projectId: true, project: { select: { code: true } } },
  });
}

// ADR 0020, ADR 0019 row 9: the assigned Merchandiser's own REASSIGN_QA_RESOURCE
// task - a QA resource deactivated while its Quality Order is still
// unsubmitted (reassignment is allowed at exactly those statuses).
export function findManyNeedingQaResourceReassignment(merchandiserId: string, db: Db = prisma) {
  return db.qualityOrder.findMany({
    where: {
      assignedMerchandiserId: merchandiserId,
      status: { in: ["AWAITING_QA", "INSPECTED", "REWORK"] },
      qaResource: { isActive: false },
    },
    select: {
      id: true,
      code: true,
      projectId: true,
      project: { select: { code: true } },
      qaResourceAssignedAt: true,
    },
  });
}

// ADR 0014/0020: the assigned Merchandiser's own progressive tasks -
// ASSIGN_QA_RESOURCE / ENTER_INSPECTION_RESULT / SUBMIT_QUALITY_ORDER /
// ADD_SHIPPING_DETAILS. Just enough to decide which (at most one) applies.
const merchandiserTaskSelect = {
  id: true,
  code: true,
  projectId: true,
  project: { select: { code: true } },
  status: true,
  createdAt: true,
  qaResourceId: true,
  qaResourceAssignedAt: true,
  inspectionEnteredAt: true,
  completedAt: true,
  shipping: { select: { id: true, completedAt: true } },
  // U3: ENTER_INSPECTION_RESULT's own timestamp while REWORK - the live
  // row's own inspection fields are null by then (resetForRework), so the
  // most recently closed round's own `reworkClosedAt` is the best available
  // "since when" for this task.
  reviewHistory: { orderBy: { roundNumber: "desc" }, take: 1, select: { reworkClosedAt: true } },
} satisfies Prisma.QualityOrderSelect;

export function findManyAssignedToForTasks(merchandiserId: string, projectIds: string[] | null, db: Db = prisma) {
  return db.qualityOrder.findMany({
    where: {
      assignedMerchandiserId: merchandiserId,
      ...(projectIds !== null ? { projectId: { in: projectIds } } : {}),
    },
    select: merchandiserTaskSelect,
  });
}

// ADR 0014/0020: PRODUCT_DESIGNER's and PMO's own independent
// DECIDE_QUALITY_ORDER task - every SUBMITTED Quality Order, letting the
// caller check which decision slot (if any) is still null for its own role.
const decisionTaskSelect = {
  id: true,
  code: true,
  projectId: true,
  project: { select: { code: true } },
  submittedAt: true,
  productDesignerDecision: true,
  pmoDecision: true,
} satisfies Prisma.QualityOrderSelect;

export function findManySubmittedForDecisionTasks(projectIds: string[] | null, db: Db = prisma) {
  return db.qualityOrder.findMany({
    where: { status: "SUBMITTED", ...(projectIds !== null ? { projectId: { in: projectIds } } : {}) },
    select: decisionTaskSelect,
  });
}

// ADR 0020's own round-archive table.
export function createReviewHistoryEntry(data: Prisma.QualityOrderReviewHistoryCreateInput, tx: Prisma.TransactionClient) {
  return tx.qualityOrderReviewHistory.create({ data });
}

export type QualityOrderReworkTriggerValue = QualityOrderReworkTrigger;
