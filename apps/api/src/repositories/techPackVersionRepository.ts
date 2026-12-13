import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";

export function findLatestByTechPack(techPackId: string, db: Db = prisma) {
  return db.techPackVersion.findFirst({
    where: { techPackId },
    orderBy: { versionNumber: "desc" },
  });
}

export function create(data: Prisma.TechPackVersionCreateInput, db: Db = prisma) {
  return db.techPackVersion.create({ data });
}

// Carries the parent TechPack along (just its scalar fields, no nested
// includes) so a caller that only has a techPackId + versionNumber - a remark
// or confirmation endpoint, say - can check `voidedAt`/`code` without a
// second query. Also carries whether this version is confirmed (just the id,
// not the full confirmation row) - `visibility.assertVersionBrowsable` (ADR
// 0013) needs that to decide whether Management may see it at all.
export function findByTechPackAndNumber(techPackId: string, versionNumber: number, db: Db = prisma) {
  return db.techPackVersion.findUnique({
    where: { techPackId_versionNumber: { techPackId, versionNumber } },
    include: { techPack: true, confirmation: { select: { id: true } } },
  });
}

// "No new version on an approved TechPack" (decided rule) is TechPack-wide, not
// per-version: once any version has been approved, the Proto Request it created
// has already fired, so the Tech Pack's job here is done.
export function hasApprovedVersion(techPackId: string, db: Db = prisma) {
  return db.techPackVersion
    .findFirst({ where: { techPackId, approval: { decision: "APPROVED" } }, select: { id: true } })
    .then((row) => row !== null);
}

// ADR 0018 (D1): the standalone TechPack cancel's own guard - "before
// Management's decision". Checks both an approval (any decision) and a
// ProtoRequest existing, even though a ProtoRequest can only exist once a
// version has been approved (so the two largely overlap) - belt and
// suspenders, cheap either way.
export function hasApprovalOrProtoRequest(techPackId: string, db: Db = prisma) {
  return db.techPackVersion
    .findFirst({
      where: { techPackId, OR: [{ approval: { isNot: null } }, { protoRequests: { some: {} } }] },
      select: { id: true },
    })
    .then((row) => row !== null);
}

// ADR 0018 (D1): a TechPackVersion may be hard-deleted only if it's the
// latest version of its TechPack and nothing downstream exists for it yet.
export function isDeletable(
  version: { id: string; techPackId: string; versionNumber: number },
  db: Db = prisma,
) {
  return Promise.all([
    findLatestByTechPack(version.techPackId, db),
    db.techPackRemark.count({ where: { techPackVersionId: version.id } }),
    db.techPackConfirmation.count({ where: { techPackVersionId: version.id } }),
    db.techPackApproval.count({ where: { techPackVersionId: version.id } }),
    db.protoRequest.count({ where: { techPackVersionId: version.id } }),
  ]).then(
    ([latest, remarks, confirmations, approvals, protoRequests]) =>
      latest?.id === version.id && remarks === 0 && confirmations === 0 && approvals === 0 && protoRequests === 0,
  );
}

// Bookkeeping cleared in the same transaction as the Version's own hard
// delete - its Attachment row(s); the storage file(s) they point at are
// removed by the caller only after this transaction commits (ADR 0018, D1).
export function removeWithAttachments(id: string, tx: Prisma.TransactionClient) {
  return tx.attachment.findMany({ where: { techPackVersionId: id } }).then(async (attachments) => {
    await tx.attachment.deleteMany({ where: { techPackVersionId: id } });
    await tx.techPackVersion.delete({ where: { id } });
    return attachments;
  });
}
