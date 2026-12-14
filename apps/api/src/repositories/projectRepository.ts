import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";
import { safeUserSelect } from "./selects";

const include = {
  createdBy: { select: safeUserSelect },
  // ADR 0018 (D1): without this, every Project response was silently
  // missing `cancelledBy` (the JSON key just never appeared at all) even
  // though `cancel()` below connects it on write - found by actually
  // looking at the rendered "Cancelled by X on Y" notice, which read
  // "Cancelled by on Y" with the name missing entirely.
  cancelledBy: { select: safeUserSelect },
} satisfies Prisma.ProjectInclude;

export function findMany(where: Prisma.ProjectWhereInput = {}, db: Db = prisma) {
  return db.project.findMany({ where, include, orderBy: { createdAt: "desc" } });
}

export function findById(id: string, db: Db = prisma) {
  return db.project.findUnique({ where: { id }, include });
}

// A narrow existence check for `visibility.assertProjectVisible` (ADR 0013)
// - a see-all role's visibility check would otherwise never notice a
// nonexistent projectId, since it returns before any membership lookup
// (which is what gives a non-see-all role's check that existence check for
// free).
export function exists(id: string, db: Db = prisma) {
  return db.project.findUnique({ where: { id }, select: { id: true } }).then((row) => row !== null);
}

export function create(data: Prisma.ProjectCreateInput, db: Db = prisma) {
  return db.project.create({ data, include });
}

// ADR 0014: a narrow select for composing a member-added/removed
// notification's message - just enough to name the Project, not the full
// detail include.
export function findCodeAndName(id: string, db: Db = prisma) {
  return db.project.findUnique({ where: { id }, select: { code: true, name: true } });
}

// ADR 0018 (D1): `visibility.assertProjectActive`'s own narrow select -
// just enough to decide whether a write may proceed, before anything else.
export function findStatusById(id: string, db: Db = prisma) {
  return db.project.findUnique({ where: { id }, select: { status: true } });
}

// ADR 0014: PMO's "Waiting for design" task - every Project (PMO is
// see-all) that has never had a TechPack created on it at all.
// ADR 0017: PMO's own tasks are project-scoped now, like every other
// non-see-all role's (`projectIds` - null for a see-all actor, i.e. ADMIN
// calling this for its own ADD_PMO-adjacent bookkeeping, if ever).
// ADR 0018 (D1, Phase 4): excludes CANCELLED - every task-list query does,
// since a cancelled Project's tasks are moot and it's frozen anyway.
export function findManyWithoutTechPacks(projectIds: string[] | null, db: Db = prisma) {
  return db.project.findMany({
    where: {
      techPacks: { none: {} },
      status: { not: "CANCELLED" },
      ...(projectIds !== null ? { id: { in: projectIds } } : {}),
    },
    select: { id: true, code: true, name: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
}

// PMO's "Add a Product Designer" task - every Project *this PMO is a member
// of* (ADR 0017 - PMO is no longer see-all) with no active PRODUCT_DESIGNER
// member. Independent of Tech Pack state on purpose: a Project can already
// have an active Tech Pack and still need this, if its only designer was
// removed or deactivated since. Excludes CANCELLED (ADR 0018, D1, Phase 4).
export function findManyWithoutActiveDesigner(projectIds: string[] | null, db: Db = prisma) {
  return db.project.findMany({
    where: {
      members: { none: { user: { role: "PRODUCT_DESIGNER", isActive: true } } },
      status: { not: "CANCELLED" },
      ...(projectIds !== null ? { id: { in: projectIds } } : {}),
    },
    select: { id: true, code: true, name: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
}

// ADR 0019 (N8): the Engineering mirror of findManyWithoutActiveDesigner
// above - independent of Tech Pack state on purpose, same reasoning. Called
// from *both* pmoTasks (scoped to that PMO's visible Projects) and
// adminTasks (unscoped) - unlike ADD_PRODUCT_DESIGNER (PMO-only) or ADD_PMO
// (ADMIN-only), confirm has no ADMIN carve-in at all, so ADMIN needs direct
// visibility into which Projects are stuck, not just a PMO's.
export function findManyWithoutActiveEngineer(projectIds: string[] | null, db: Db = prisma) {
  return db.project.findMany({
    where: {
      members: { none: { user: { role: "ENGINEERING", isActive: true } } },
      status: { not: "CANCELLED" },
      ...(projectIds !== null ? { id: { in: projectIds } } : {}),
    },
    select: { id: true, code: true, name: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
}

// ADR 0017 point 7: ADMIN's safety-net task - every Project with no active
// PMO member at all. Always unscoped (`null`) - only ADMIN (see-all) calls
// this, and the whole point is to catch a Project nobody with PMO
// visibility can even see is missing one. Excludes CANCELLED (ADR 0018,
// D1, Phase 4) - nobody needs a PMO added to a Project that's over.
export function findManyWithoutActivePmo(db: Db = prisma) {
  return db.project.findMany({
    where: { members: { none: { user: { role: "PMO", isActive: true } } }, status: { not: "CANCELLED" } },
    select: { id: true, code: true, name: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
}

// B1 (bug): PRODUCT_DESIGNER's own "no active Tech Pack yet" task, scoped
// to Projects they're a member of (`projectIds`, from `visibleProjectIds` -
// null for a see-all actor, though no see-all role currently calls this).
// "Active" means not voided, not "zero TechPack rows ever" like PMO's
// version above: a Management rejection always creates a live successor
// TechPack in the same transaction it voids the old one (ADR 0006/0009),
// and that successor already gets its own UPLOAD_FIRST_VERSION task once
// it exists - this must not also fire for a Project mid-revision. Excludes
// CANCELLED (ADR 0018, D1, Phase 4).
export function findManyWithoutActiveTechPack(projectIds: string[] | null, db: Db = prisma) {
  return db.project.findMany({
    where: {
      techPacks: { none: { voidedAt: null } },
      status: { not: "CANCELLED" },
      ...(projectIds !== null ? { id: { in: projectIds } } : {}),
    },
    select: { id: true, code: true, name: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
}

// Locks the row for the life of the enclosing transaction - used by
// techPackService.createTechPack so the "at most one non-voided TechPack per
// Project per phase" check and the insert that follows it can't race a
// concurrent create for the same Project. Same raw-query pattern as
// techPackRepository.lockById (Prisma has no typed `SELECT ... FOR UPDATE`).
export async function lockById(id: string, tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${id} FOR UPDATE`;
  return tx.project.findUnique({ where: { id } });
}

// ADR 0018 (D1): generalizes TechPack's void shape to Project - all four
// set together, never partially.
export function cancel(
  id: string,
  data: { cancelledById: string; cancelReason: string },
  db: Db = prisma,
) {
  return db.project.update({
    where: { id },
    data: {
      status: "CANCELLED",
      cancelReason: data.cancelReason,
      cancelledAt: new Date(),
      cancelledBy: { connect: { id: data.cancelledById } },
    },
    include,
  });
}

// ADR 0018 (D1): reopen - clears the current-state cancel columns back to
// null (they only mean something while `status === 'CANCELLED'`); the
// cancellation itself survives in `ProjectStatusHistory`, written by the
// caller in the same transaction.
export function reopen(id: string, db: Db = prisma) {
  return db.project.update({
    where: { id },
    data: { status: "ACTIVE", cancelReason: null, cancelledById: null, cancelledAt: null },
    include,
  });
}

// ADR 0018 (D1): hard delete, allowed only once the service has confirmed
// zero TechPack rows exist for this Project - clears the bookkeeping rows
// that always exist otherwise (the creator's own membership, ADR 0013) in
// the same transaction, since those aren't real history for this purpose.
export function removeWithMembership(id: string, tx: Prisma.TransactionClient) {
  // ADR 0018 (D1): `ProjectStatusHistory` (the cancel/reopen log) is
  // bookkeeping too, same as ProjectMember/ProjectMemberHistory - a
  // Project that was ever cancelled and reopened, then reached zero
  // TechPacks some other way, must still be deletable. Found by actually
  // running the Cancel -> Reopen -> Delete flow end to end (ADR 0018's own
  // "no scratch scripts, but do take this seriously" screenshot check) -
  // this FK was silently blocking a delete the ADR's own rule says should
  // succeed, surfacing the generic "has history" message for the wrong
  // reason.
  return tx.projectStatusHistory
    .deleteMany({ where: { projectId: id } })
    .then(() => tx.projectMemberHistory.deleteMany({ where: { projectId: id } }))
    .then(() => tx.projectMember.deleteMany({ where: { projectId: id } }))
    .then(() => tx.project.delete({ where: { id } }));
}
