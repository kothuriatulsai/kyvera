import { Prisma } from "@prisma/client";
import * as techPackRepository from "../repositories/techPackRepository";
import * as techPackVersionRepository from "../repositories/techPackVersionRepository";
import * as techPackConfirmationRepository from "../repositories/techPackConfirmationRepository";
import * as projectRepository from "../repositories/projectRepository";
import { prisma } from "../repositories/prismaClient";
import * as notificationService from "./notificationService";
import { attachmentStorage, isAllowedAttachmentExtension, MAX_ATTACHMENT_SIZE_BYTES } from "./storage";
import { isRemarkDeletableBy } from "./techPackReviewService";
import type { Actor } from "./tokenService";
import * as visibility from "./visibility";
import { ConflictError, NotFoundError, ValidationError } from "./errors";

export interface UploadedFile {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface CreateTechPackInput {
  projectId: string;
  notes?: string;
  files: UploadedFile[];
}

export interface UploadTechPackVersionInput {
  notes?: string;
  files: UploadedFile[];
}

interface SavedFile {
  storageKey: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

// Defence in depth: `attachmentUpload` (the multer middleware) already enforces
// the allowlist and size limit at the HTTP layer, but a service that can be
// reached another way later (or a test that builds the input directly) should
// not silently lose that policy.
function validateFiles(files: UploadedFile[]) {
  if (files.length === 0) {
    throw new ValidationError("At least one file is required");
  }
  for (const file of files) {
    if (!isAllowedAttachmentExtension(file.originalName)) {
      throw new ValidationError(`${file.originalName} has a file type that is not allowed`);
    }
    if (file.sizeBytes > MAX_ATTACHMENT_SIZE_BYTES) {
      throw new ValidationError(`${file.originalName} exceeds the maximum upload size`);
    }
  }
}

// Writes bytes to storage *before* the enclosing interactive transaction, not
// inside it: Prisma's default transaction timeout (5s) is sized for database
// work, not for however long saving one or several files takes, and a
// transaction that gets killed by that timeout after `attachmentStorage.save()`
// already ran would leave the file on disk with no `Attachment` row pointing
// at it. Saving first means the transaction below only ever does DB writes;
// `deleteSavedFiles` is the counterpart cleanup if that transaction then fails
// for an unrelated reason (a 404/409 check, a constraint violation, ...).
async function saveFilesToStorage(files: UploadedFile[]): Promise<SavedFile[]> {
  const saved: SavedFile[] = [];
  try {
    for (const file of files) {
      const { storageKey } = await attachmentStorage.save({
        buffer: file.buffer,
        suggestedName: file.originalName,
      });
      saved.push({
        storageKey,
        originalName: file.originalName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
      });
    }
    return saved;
  } catch (err) {
    await deleteSavedFiles(saved);
    throw err;
  }
}

// Best-effort: a delete failure here must not hide the original error that
// triggered the cleanup, so failures are swallowed rather than rethrown. A
// storage key that fails to delete is an orphan file, not a correctness bug -
// the `Attachment` row that would have pointed at it was never written.
async function deleteSavedFiles(saved: SavedFile[]) {
  await Promise.allSettled(saved.map((file) => attachmentStorage.delete(file.storageKey)));
}

async function createAttachmentRows(
  saved: SavedFile[],
  uploadedById: string,
  techPackVersionId: string,
  tx: Prisma.TransactionClient,
) {
  for (const file of saved) {
    await tx.attachment.create({
      data: {
        storageKey: file.storageKey,
        originalName: file.originalName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        uploadedBy: { connect: { id: uploadedById } },
        techPackVersion: { connect: { id: techPackVersionId } },
      },
    });
  }
}

export async function createTechPack(actor: Actor, input: CreateTechPackInput) {
  // ADR 0013: checked before anything expensive (file saves, the
  // transaction below) - a Product Designer who isn't a member of this
  // Project shouldn't be able to tell the difference between "doesn't
  // exist" and "exists but I can't see it", and shouldn't have their upload
  // written to disk either way.
  await visibility.assertProjectVisible(actor, input.projectId);
  await visibility.assertProjectActive(input.projectId);
  const createdById = actor.id;

  validateFiles(input.files);

  const saved = await saveFilesToStorage(input.files);

  let techPackId: string;
  try {
    techPackId = await prisma.$transaction(async (tx) => {
      // Locks the Project row so "at most one non-voided TechPack per Project
      // per phase" and the insert that follows it are atomic together - two
      // concurrent creates for the same Project now serialize on this lock
      // instead of both reading "no active TechPack yet" and both proceeding.
      const project = await projectRepository.lockById(input.projectId, tx);
      if (!project) {
        throw new NotFoundError(`Project ${input.projectId} not found`);
      }

      const active = await techPackRepository.findActiveByProjectAndPhase(project.id, project.phase, tx);
      if (active) {
        throw new ConflictError(
          `Project ${project.id} already has an active Tech Pack (${active.code}) for its current phase`,
        );
      }

      const techPack = await techPackRepository.create(
        {
          project: { connect: { id: project.id } },
          phase: project.phase,
          createdBy: { connect: { id: createdById } },
        },
        tx,
      );

      const version = await techPackVersionRepository.create(
        {
          techPack: { connect: { id: techPack.id } },
          versionNumber: 1,
          notes: input.notes,
          uploadedBy: { connect: { id: createdById } },
        },
        tx,
      );

      await createAttachmentRows(saved, createdById, version.id, tx);

      await notificationService.notifyVersionUploaded(
        tx,
        actor,
        techPack.id,
        techPack.code,
        project.id,
        version.versionNumber,
      );

      return techPack.id;
    });
  } catch (err) {
    await deleteSavedFiles(saved);
    throw err;
  }

  return getTechPack(actor, techPackId);
}

export async function uploadTechPackVersion(
  actor: Actor,
  techPackId: string,
  input: UploadTechPackVersionInput,
) {
  const projectId = await visibility.assertTechPackVisibleById(actor, techPackId);
  await visibility.assertProjectActive(projectId);
  const uploadedById = actor.id;

  validateFiles(input.files);

  const saved = await saveFilesToStorage(input.files);

  try {
    await prisma.$transaction(async (tx) => {
      const techPack = await techPackRepository.lockById(techPackId, tx);
      if (!techPack) {
        throw new NotFoundError(`Tech Pack ${techPackId} not found`);
      }
      if (techPack.voidedAt) {
        throw new ConflictError(`Tech Pack ${techPack.code} is voided and cannot take a new version`);
      }
      if (await techPackVersionRepository.hasApprovedVersion(techPackId, tx)) {
        throw new ConflictError(
          `Tech Pack ${techPack.code} is already approved and cannot take a new version`,
        );
      }

      const latest = await techPackVersionRepository.findLatestByTechPack(techPackId, tx);
      const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;

      const version = await techPackVersionRepository.create(
        {
          techPack: { connect: { id: techPackId } },
          versionNumber: nextVersionNumber,
          notes: input.notes,
          uploadedBy: { connect: { id: uploadedById } },
        },
        tx,
      );

      await createAttachmentRows(saved, uploadedById, version.id, tx);

      await notificationService.notifyVersionUploaded(
        tx,
        actor,
        techPackId,
        techPack.code,
        techPack.projectId,
        version.versionNumber,
      );
    });
  } catch (err) {
    await deleteSavedFiles(saved);
    throw err;
  }

  return getTechPack(actor, techPackId);
}

export async function listTechPacks(actor: Actor, projectId?: string) {
  const stageWhere = visibility.techPackStageWhere(actor.role);
  if (stageWhere === null) {
    return [];
  }

  const visibleIds = await visibility.visibleProjectIds(actor);
  const where: Prisma.TechPackWhereInput = { ...stageWhere };
  if (projectId) {
    where.projectId = projectId;
  } else if (visibleIds !== null) {
    where.projectId = { in: visibleIds };
  }
  // A caller who passed ?projectId= for a Project outside their visible set
  // gets an empty list, not a 403/404 - same "lists filter" rule as any
  // other list endpoint; assertProjectVisible is what 404s a *detail* read.
  if (projectId && visibleIds !== null && !visibleIds.includes(projectId)) {
    return [];
  }

  const techPacks = await techPackRepository.findMany(where);
  // ADR 0018 (D1): `canDelete` is true only when zero versions exist - the
  // list include selects the count, not the raw `_count` wrapper.
  return techPacks.map(({ _count, ...techPack }) => ({ ...techPack, canDelete: _count.versions === 0 }));
}

export async function getTechPack(actor: Actor, id: string) {
  const techPack = await techPackRepository.findById(id);
  if (!techPack) {
    throw new NotFoundError(`Tech Pack ${id} not found`);
  }
  const shaped = await visibility.visibleTechPackDetail(actor, techPack);
  const versions = await Promise.all(
    shaped.versions.map(async (version) => ({
      ...version,
      // ADR 0018 (D1): per-remark `canDelete`, same computation
      // `listTechPackRemarks` uses - without this, `GET /tech-packs/:id`
      // (what the web app actually reads) always came back with every
      // remark's `canDelete` simply missing, so the per-remark Delete
      // button could never appear at all, regardless of role/timing/window.
      remarks: await Promise.all(
        version.remarks.map(async (remark) => ({
          ...remark,
          canDelete: await isRemarkDeletableBy(actor, remark, techPack, id, version.versionNumber),
        })),
      ),
      canDelete: await techPackVersionRepository.isDeletable({
        id: version.id,
        techPackId: id,
        versionNumber: version.versionNumber,
      }),
    })),
  );
  // ADR 0018 (D1): the TechPack's own `canDelete` is computed from the raw
  // row, not the narrowed `versions` `visibleTechPackDetail` returns -
  // Management's own shaped view only ever shows confirmed versions, which
  // would wrongly read as "zero versions" for one that actually has an
  // unconfirmed version too.
  return { ...shaped, versions, canDelete: !(await techPackRepository.hasAnyVersion(id)) };
}

// ---------------------------------------------------------------------------
// ADR 0018 (D1): delete vs. cancel/void.
// ---------------------------------------------------------------------------

export interface CancelTechPackInput {
  reason: string;
}

// Abandons a TechPack nobody has rejected - the Project's being redirected
// and this design is no longer wanted, independent of whether Engineering/
// Management ever weighed in. Unlike a rejection, this creates no successor
// ("we're done trying", not "try again"), and is blocked once Management
// has already decided (an approval exists) or a Proto Request already
// exists off any version - by then it's too late, the same `hasApprovedVersion`-
// style guard every other TechPack write already uses.
export async function cancelTechPack(actor: Actor, techPackId: string, input: CancelTechPackInput) {
  const projectId = await visibility.assertTechPackVisibleById(actor, techPackId);
  await visibility.assertProjectActive(projectId);

  const reason = input.reason.trim();
  if (reason === "") {
    throw new ValidationError("reason is required");
  }

  await prisma.$transaction(async (tx) => {
    const techPack = await techPackRepository.lockById(techPackId, tx);
    if (!techPack) {
      throw new NotFoundError(`Tech Pack ${techPackId} not found`);
    }
    if (techPack.voidedAt) {
      throw new ConflictError(`Tech Pack ${techPack.code} is already voided`);
    }
    if (await techPackVersionRepository.hasApprovalOrProtoRequest(techPackId, tx)) {
      throw new ConflictError(
        `Tech Pack ${techPack.code} already has a Management decision or a Proto Request and can no longer be cancelled`,
      );
    }

    await techPackRepository.voidTechPack(
      techPackId,
      { voidedById: actor.id, voidReason: reason, voidedVia: "CANCELLED" },
      tx,
    );

    const latest = await techPackVersionRepository.findLatestByTechPack(techPackId, tx);
    const latestConfirmed = latest ? (await techPackConfirmationRepository.findByVersion(latest.id, tx)) !== null : false;

    await notificationService.notifyTechPackCancelled(
      tx,
      actor,
      techPackId,
      techPack.code,
      techPack.projectId,
      latestConfirmed,
    );
  });

  return getTechPack(actor, techPackId);
}

// ADR 0018 (D1): hard delete, allowed only if zero TechPackVersion rows
// exist (a placeholder created by mistake, nothing uploaded yet). The
// schema's own onDelete: Restrict stays as a backstop only - see the ADR.
export async function deleteTechPack(actor: Actor, techPackId: string): Promise<void> {
  const projectId = await visibility.assertTechPackVisibleById(actor, techPackId);
  await visibility.assertProjectActive(projectId);

  if (await techPackRepository.hasAnyVersion(techPackId)) {
    throw new ConflictError("This Tech Pack has history and cannot be deleted - cancel it instead");
  }

  try {
    await techPackRepository.remove(techPackId);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new NotFoundError(`Tech Pack ${techPackId} not found`);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      throw new ConflictError("This Tech Pack has history and cannot be deleted - cancel it instead");
    }
    throw err;
  }
}

// ADR 0018 (D1): hard delete, allowed only for the latest version of its
// TechPack with nothing downstream yet (`isDeletable`). DB rows are deleted
// in a transaction first; the storage file(s) are only removed *after* that
// transaction commits, and a storage failure there is logged as an orphaned
// file, never surfaced as a request failure - the Attachment rows are
// already gone by then, so there's no dangling DB reference to worry about,
// only a stray file on disk.
export async function deleteTechPackVersion(
  actor: Actor,
  techPackId: string,
  versionNumber: number,
): Promise<void> {
  const projectId = await visibility.assertTechPackVisibleById(actor, techPackId);
  await visibility.assertProjectActive(projectId);

  const version = await techPackVersionRepository.findByTechPackAndNumber(techPackId, versionNumber);
  if (!version) {
    throw new NotFoundError(`Tech Pack ${techPackId} has no version ${versionNumber}`);
  }
  if (!(await techPackVersionRepository.isDeletable(version))) {
    throw new ConflictError(`Version ${versionNumber} has history and cannot be deleted`);
  }

  let deletedAttachments: { storageKey: string }[];
  try {
    deletedAttachments = await prisma.$transaction((tx) =>
      techPackVersionRepository.removeWithAttachments(version.id, tx),
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new NotFoundError(`Tech Pack ${techPackId} has no version ${versionNumber}`);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      throw new ConflictError(`Version ${versionNumber} has history and cannot be deleted`);
    }
    throw err;
  }

  const results = await Promise.allSettled(
    deletedAttachments.map((attachment) => attachmentStorage.delete(attachment.storageKey)),
  );
  results.forEach((result, i) => {
    if (result.status === "rejected") {
      console.error(
        `ADR 0018: orphaned attachment file after deleting Tech Pack ${techPackId} version ${versionNumber} ` +
          `(storageKey=${deletedAttachments[i].storageKey}):`,
        result.reason,
      );
    }
  });
}
