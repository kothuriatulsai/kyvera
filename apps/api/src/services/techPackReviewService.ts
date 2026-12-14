import { Prisma } from "@prisma/client";
import * as techPackRepository from "../repositories/techPackRepository";
import * as techPackVersionRepository from "../repositories/techPackVersionRepository";
import * as techPackRemarkRepository from "../repositories/techPackRemarkRepository";
import * as techPackConfirmationRepository from "../repositories/techPackConfirmationRepository";
import { prisma } from "../repositories/prismaClient";
import * as notificationService from "./notificationService";
import type { Actor } from "./tokenService";
import * as visibility from "./visibility";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";

const MAX_REMARK_BODY_LENGTH = 5000;

// ADR 0018 (D1): the remark soft-delete window - a quick "oops, fix my
// typo" undo, not a general editing grace period.
const REMARK_DELETE_WINDOW_MS = 15 * 60 * 1000;

export interface AddTechPackRemarkInput {
  body: string;
}

function findVersionOrThrow(techPackId: string, versionNumber: number, tx?: Prisma.TransactionClient) {
  return techPackVersionRepository
    .findByTechPackAndNumber(techPackId, versionNumber, tx)
    .then((version) => {
      if (!version) {
        throw new NotFoundError(`Tech Pack ${techPackId} has no version ${versionNumber}`);
      }
      return version;
    });
}

// Engineering's feedback loop with the Product Designer (SOP Stage 3). Allowed
// on any version, latest or not - a remark is discussion of review history,
// not an action gated to "the one version currently under review" - and
// refused only once the TechPack itself is voided, since a voided TechPack's
// review is over.
export async function addTechPackRemark(
  actor: Actor,
  techPackId: string,
  versionNumber: number,
  input: AddTechPackRemarkInput,
) {
  const projectId = await visibility.assertTechPackVisibleById(actor, techPackId);
  await visibility.assertProjectActive(projectId);

  const body = input.body.trim();
  if (body === "") {
    throw new ValidationError("body is required and must be a non-empty string");
  }
  if (body.length > MAX_REMARK_BODY_LENGTH) {
    throw new ValidationError(`body must be at most ${MAX_REMARK_BODY_LENGTH} characters`);
  }

  const version = await findVersionOrThrow(techPackId, versionNumber);
  if (version.techPack.voidedAt) {
    throw new ConflictError(`Tech Pack ${version.techPack.code} is voided and cannot take new remarks`);
  }

  return prisma.$transaction(async (tx) => {
    const remark = await techPackRemarkRepository.create(
      {
        techPackVersion: { connect: { id: version.id } },
        author: { connect: { id: actor.id } },
        body,
      },
      tx,
    );

    await notificationService.notifyRemarkAdded(
      tx,
      actor,
      techPackId,
      version.techPack.code,
      version.techPack.projectId,
      versionNumber,
    );

    return remark;
  });
}

/** ADR 0013: "no remarks" is a content rule, not a visibility one, for the
 * one role it applies to - a Management-visible (confirmed) version is
 * still a 404 if it isn't visible at all, but once it is, the remarks come
 * back empty rather than the request failing. */
export async function listTechPackRemarks(actor: Actor, techPackId: string, versionNumber: number) {
  const version = await findVersionOrThrow(techPackId, versionNumber);
  await visibility.assertVersionBrowsable(actor, version.techPack, version);
  if (!visibility.remarksVisibleTo(actor.role)) {
    return [];
  }
  const remarks = await techPackRemarkRepository.findByVersion(version.id);
  return Promise.all(
    remarks.map(async (remark) => ({
      ...remark,
      canDelete: await isRemarkDeletableBy(actor, remark, version.techPack, techPackId, versionNumber),
    })),
  );
}

// Engineering's sign-off (SOP Stage 3). Row-locks the TechPack (ADR 0006 point
// 4/CLAUDE.md's decided locking rule) so this can't race a concurrent upload
// that would otherwise make `versionNumber` stop being the latest version
// underneath it, or a concurrent confirm of the same version.
export async function confirmTechPackVersion(actor: Actor, techPackId: string, versionNumber: number) {
  const projectId = await visibility.assertTechPackVisibleById(actor, techPackId);
  await visibility.assertProjectActive(projectId);
  const confirmedById = actor.id;

  try {
    return await prisma.$transaction(async (tx) => {
      const techPack = await techPackRepository.lockById(techPackId, tx);
      if (!techPack) {
        throw new NotFoundError(`Tech Pack ${techPackId} not found`);
      }

      const version = await findVersionOrThrow(techPackId, versionNumber, tx);

      if (techPack.voidedAt) {
        throw new ConflictError(`Tech Pack ${techPack.code} is voided and cannot be confirmed`);
      }
      if (await techPackVersionRepository.hasApprovedVersion(techPackId, tx)) {
        throw new ConflictError(`Tech Pack ${techPack.code} is already approved`);
      }

      const latest = await techPackVersionRepository.findLatestByTechPack(techPackId, tx);
      if (!latest || latest.id !== version.id) {
        throw new ConflictError(
          `Version ${versionNumber} is not the latest version of Tech Pack ${techPack.code}`,
        );
      }

      const existing = await techPackConfirmationRepository.findByVersion(version.id, tx);
      if (existing) {
        throw new ConflictError(
          `Version ${versionNumber} of Tech Pack ${techPack.code} is already confirmed`,
        );
      }

      const confirmation = await techPackConfirmationRepository.create(
        {
          techPackVersion: { connect: { id: version.id } },
          confirmedBy: { connect: { id: confirmedById } },
        },
        tx,
      );

      await notificationService.notifyVersionConfirmed(
        tx,
        actor,
        techPackId,
        techPack.code,
        techPack.projectId,
        versionNumber,
      );

      return confirmation;
    });
  } catch (err) {
    // Defence in depth behind the explicit `existing` check above: the unique
    // constraint on `techPackVersionId` is the backstop if two confirms on the
    // same version still land inside the lock window together.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new ConflictError(`Version ${versionNumber} of Tech Pack ${techPackId} is already confirmed`);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// ADR 0018 (D1): remark soft-delete.
// ---------------------------------------------------------------------------

type RemarkLike = {
  id: string;
  techPackVersionId: string;
  authorId: string;
  createdAt: Date;
  deletedAt: Date | null;
};

// Author only, within the window, and only if nothing has happened on the
// version since - no later remark (by anyone), no confirmation, and no
// newer version uploaded to the TechPack. Also false once the TechPack is
// voided (matches `canRemark`'s own gate) or once already deleted. No ADMIN
// exemption (ADR 0009's reasoning extended) - an author who happens to be
// ADMIN is treated exactly like any other author, nothing more.
export async function isRemarkDeletableBy(
  actor: Actor,
  remark: RemarkLike,
  techPack: { voidedAt: Date | null },
  techPackId: string,
  versionNumber: number,
): Promise<boolean> {
  if (remark.deletedAt || techPack.voidedAt || remark.authorId !== actor.id) return false;
  if (Date.now() - remark.createdAt.getTime() > REMARK_DELETE_WINDOW_MS) return false;

  const latestVersion = await techPackVersionRepository.findLatestByTechPack(techPackId);
  if (latestVersion?.versionNumber !== versionNumber) return false;

  const [laterRemark, confirmation] = await Promise.all([
    prisma.techPackRemark.findFirst({
      where: {
        techPackVersionId: remark.techPackVersionId,
        id: { not: remark.id },
        createdAt: { gte: remark.createdAt },
      },
      select: { id: true },
    }),
    techPackConfirmationRepository.findByVersion(latestVersion.id),
  ]);
  return !laterRemark && !confirmation;
}

export async function deleteTechPackRemark(
  actor: Actor,
  techPackId: string,
  versionNumber: number,
  remarkId: string,
) {
  const projectId = await visibility.assertTechPackVisibleById(actor, techPackId);
  await visibility.assertProjectActive(projectId);

  const version = await findVersionOrThrow(techPackId, versionNumber);

  const remark = await techPackRemarkRepository.findById(remarkId);
  if (!remark || remark.techPackVersionId !== version.id) {
    throw new NotFoundError(`Remark ${remarkId} not found`);
  }
  if (remark.authorId !== actor.id) {
    throw new ForbiddenError("Only the author may delete this remark");
  }
  if (remark.deletedAt) {
    throw new ConflictError("This remark has already been deleted");
  }
  if (!(await isRemarkDeletableBy(actor, remark, version.techPack, techPackId, versionNumber))) {
    throw new ConflictError(
      "This remark can no longer be deleted - the 15-minute window has passed, or something has happened on " +
        "this version since (a later remark, a confirmation, or a new version)",
    );
  }

  return techPackRemarkRepository.softDelete(remarkId, actor.id);
}
