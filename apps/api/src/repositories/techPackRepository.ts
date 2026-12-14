import type { Prisma, ProjectPhase } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";
import { safeUserSelect } from "./selects";

const versionInclude = {
  uploadedBy: { select: safeUserSelect },
  attachments: {
    include: { uploadedBy: { select: safeUserSelect } },
    orderBy: { uploadedAt: "asc" },
  },
  // ADR 0018 (D1): `deletedBy` must be included too - without it, `GET
  // /tech-packs/:id` (what the web app reads) rendered "Remark deleted by
  // on <date>" with the actor's name silently missing, the same gap
  // `cancelledBy` had on Project before this ADR's own fix for that.
  remarks: {
    include: { author: { select: safeUserSelect }, deletedBy: { select: safeUserSelect } },
    orderBy: { createdAt: "asc" },
  },
  confirmation: { include: { confirmedBy: { select: safeUserSelect } } },
  approval: { include: { decidedBy: { select: safeUserSelect } } },
} satisfies Prisma.TechPackVersionInclude;

const detailInclude = {
  // ADR 0018 (D1): `status` lets the web app hide every TechPack action
  // once the Project is CANCELLED - see the shared-types doc comment on
  // `TechPackDetail.project`.
  project: { select: { id: true, code: true, name: true, phase: true, status: true } },
  createdBy: { select: safeUserSelect },
  voidedBy: { select: safeUserSelect },
  supersedes: { select: { id: true, code: true } },
  supersededBy: { select: { id: true, code: true } },
  versions: { include: versionInclude, orderBy: { versionNumber: "desc" } },
} satisfies Prisma.TechPackInclude;

const listInclude = {
  project: { select: { id: true, code: true, name: true } },
  createdBy: { select: safeUserSelect },
  // ADR 0018 (D1): `techPackService` turns this into `canDelete` (true only
  // when zero versions exist) rather than exposing the raw count.
  _count: { select: { versions: true } },
} satisfies Prisma.TechPackInclude;

export function findMany(where: Prisma.TechPackWhereInput, db: Db = prisma) {
  return db.techPack.findMany({ where, include: listInclude, orderBy: { createdAt: "desc" } });
}

export function findById(id: string, db: Db = prisma) {
  return db.techPack.findUnique({ where: { id }, include: detailInclude });
}

// A narrow select for an early visibility check (ADR 0013) before a service
// does anything expensive (saving uploaded files, opening a transaction) -
// just enough to call `assertProjectVisible`, not the full detail include.
export function findScopeById(id: string, db: Db = prisma) {
  return db.techPack.findUnique({ where: { id }, select: { projectId: true } });
}

// At most one non-voided TechPack per Project per phase (decided rule, enforced
// here rather than a DB constraint - see techPackService.createTechPack).
export function findActiveByProjectAndPhase(projectId: string, phase: ProjectPhase, db: Db = prisma) {
  return db.techPack.findFirst({ where: { projectId, phase, voidedAt: null } });
}

// ADR 0019 (N8, row 3): mirrors `canUploadVersion`'s own gate
// (`!hasApprovedVersion`) exactly - "does this Project still have a Tech
// Pack a Product Designer could still act on" (upload a version, or cancel
// it). True even for a zero-version TechPack - there's nothing
// version-specific to check yet, same reasoning `canUploadVersion` already
// uses.
export async function hasUnapprovedActiveTechPack(projectId: string, db: Db = prisma): Promise<boolean> {
  const count = await db.techPack.count({
    where: { projectId, voidedAt: null, versions: { none: { approval: { decision: "APPROVED" } } } },
  });
  return count > 0;
}

// ADR 0019 (N8, row 4): "does this Project have a Tech Pack whose *latest*
// version has no Engineering confirmation yet" - not just "any version
// unconfirmed," since an older, already-confirmed-and-superseded version
// having a null confirmation would never happen, but the shape mirrors
// `taskService.engineeringTasks`'s own REVIEW_VERSION condition regardless,
// for consistency. Only considers TechPacks that have at least one version -
// a zero-version TechPack is PRODUCT_DESIGNER's job (row 3), not
// Engineering's, until something exists to confirm.
export async function hasUnconfirmedLatestVersion(projectId: string, db: Db = prisma): Promise<boolean> {
  const techPacks = await db.techPack.findMany({
    where: { projectId, voidedAt: null, versions: { some: {} } },
    select: {
      versions: {
        orderBy: { versionNumber: "desc" },
        take: 1,
        select: { confirmation: { select: { id: true } } },
      },
    },
  });
  return techPacks.some((tp) => tp.versions[0]?.confirmation === null);
}

// ADR 0018 (D1): a Project may be hard-deleted only if zero TechPack rows
// exist for it, ever (even voided ones count as history) - ProtoRequest/
// ProtoWork are unreachable without a TechPack existing first, so they need
// no separate check.
export function existsForProject(projectId: string, db: Db = prisma) {
  return db.techPack.findFirst({ where: { projectId }, select: { id: true } }).then((row) => row !== null);
}

// ADR 0018 (D1): a TechPack may be hard-deleted only if it has zero
// TechPackVersion rows (nothing uploaded yet).
export function hasAnyVersion(techPackId: string, db: Db = prisma) {
  return db.techPackVersion
    .findFirst({ where: { techPackId }, select: { id: true } })
    .then((row) => row !== null);
}

export function create(data: Prisma.TechPackCreateInput, db: Db = prisma) {
  return db.techPack.create({ data });
}

// Void traceability lives on the row itself (ADR 0006 point 3) even though
// the full decision record - who, when, the rest of the notes - is also on
// the TechPackApproval row for a rejection; the two aren't redundant, this
// copy is for "why was this voided" as a direct column read. Shared by both
// void paths (ADR 0018, D1) - `voidedVia` is what tells them apart on
// display, since a rejection also creates a successor and a cancel never
// does, which the caller handles separately either way.
export function voidTechPack(
  id: string,
  data: { voidedById: string; voidReason: string; voidedVia: "REJECTED" | "CANCELLED" },
  db: Db = prisma,
) {
  return db.techPack.update({
    where: { id },
    data: {
      voidedAt: new Date(),
      voidedBy: { connect: { id: data.voidedById } },
      voidReason: data.voidReason,
      voidedVia: data.voidedVia,
    },
  });
}

// ADR 0018 (D1): hard delete, allowed only once the service has confirmed
// zero TechPackVersion rows exist (`hasAnyVersion` above) - no bookkeeping
// rows to clear first, since a zero-version TechPack has no other children.
export function remove(id: string, db: Db = prisma) {
  return db.techPack.delete({ where: { id } });
}

// Locks the row for the life of the enclosing transaction so a concurrent
// version upload (or, once it exists, an approval) can't race past this read -
// e.g. approve a version that stopped being the latest a moment earlier.
// `SELECT ... FOR UPDATE` has no typed Prisma equivalent, hence the raw query.
export async function lockById(id: string, tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM tech_packs WHERE id = ${id} FOR UPDATE`;
  return tx.techPack.findUnique({ where: { id } });
}

// ADR 0014, PRODUCT_DESIGNER/ENGINEERING tasks: just the latest version of
// each matching TechPack (empty array if it has none yet), plus that
// version's *latest* remark and its author's role - not every remark, and
// not just whether any exist. Whose turn it is depends on who spoke last.
const latestVersionForTaskSelect = {
  id: true,
  versionNumber: true,
  // U3: when this version was uploaded - REVIEW_VERSION's own timestamp.
  uploadedAt: true,
  confirmation: { select: { id: true } },
  remarks: {
    select: { createdAt: true, author: { select: { role: true } } },
    orderBy: { createdAt: "desc" },
    take: 1,
  },
} satisfies Prisma.TechPackVersionSelect;

export function findManyWithLatestVersion(where: Prisma.TechPackWhereInput, db: Db = prisma) {
  return db.techPack.findMany({
    where,
    select: {
      id: true,
      code: true,
      projectId: true,
      // U3: UPLOAD_FIRST_VERSION's own timestamp, for a TechPack with no
      // version yet.
      createdAt: true,
      project: { select: { code: true } },
      versions: { orderBy: { versionNumber: "desc" }, take: 1, select: latestVersionForTaskSelect },
    },
  });
}

// ADR 0014, MANAGEMENT's "Decide" task: every version (not just the
// latest), narrow confirmation/approval only - enough to find the latest
// *confirmed* version and detect a newer, still-unconfirmed one on top of
// it (mirrors visibility.visibleTechPackDetail's hasPendingNewerVersion).
const versionForDecisionTaskSelect = {
  id: true,
  versionNumber: true,
  // U3: DECIDE_VERSION's own timestamp - when Engineering confirmed this
  // version, which is what actually put it in front of Management.
  confirmation: { select: { id: true, confirmedAt: true } },
  approval: { select: { id: true } },
} satisfies Prisma.TechPackVersionSelect;

export function findManyForDecisionTasks(where: Prisma.TechPackWhereInput, db: Db = prisma) {
  return db.techPack.findMany({
    where,
    select: {
      id: true,
      code: true,
      projectId: true,
      project: { select: { code: true } },
      versions: { orderBy: { versionNumber: "desc" }, select: versionForDecisionTaskSelect },
    },
  });
}
