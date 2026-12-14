import type { Prisma, UserRole } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";
import { safeUserSelect } from "./selects";

const memberInclude = {
  user: { select: safeUserSelect },
  addedBy: { select: safeUserSelect },
} satisfies Prisma.ProjectMemberInclude;

export function findByProject(projectId: string, db: Db = prisma) {
  return db.projectMember.findMany({
    where: { projectId },
    include: memberInclude,
    orderBy: { addedAt: "asc" },
  });
}

export function findByProjectAndUser(projectId: string, userId: string, db: Db = prisma) {
  return db.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
}

// Every projectId a user is a member of - the input to layer A's list/detail
// filtering for a non-see-all role (services/visibility.ts).
export function findProjectIdsForUser(userId: string, db: Db = prisma) {
  return db.projectMember.findMany({ where: { userId }, select: { projectId: true } });
}

// The "other direction" of findByProject - a user's own membership list, for
// the Users page's per-user Projects view (ADR 0013).
export function findProjectsForUser(userId: string, db: Db = prisma) {
  return db.projectMember.findMany({
    where: { userId },
    include: { project: { select: { id: true, code: true, name: true } } },
    orderBy: { addedAt: "asc" },
  });
}

// ADR 0014: recipient resolution for a Project-scoped notification - every
// *active* member of this Project whose role matches, regardless of how they
// became visible to it (membership is the only route for a non-see-all
// role). Also ADR 0017's last-PMO-removal guard reuses this for its count -
// both need the same "active" filter, so one fix covers both. Previously
// missing `isActive` entirely - a deactivated member kept getting notified,
// independent of ADR 0017; found while widening this for PMO.
export function findUserIdsByProjectAndRole(projectId: string, role: UserRole, db: Db = prisma) {
  return db.projectMember.findMany({
    where: { projectId, user: { role, isActive: true } },
    select: { userId: true },
  });
}

// ADR 0019 (N8): every ACTIVE Project this user is currently a member of -
// the candidate set for "are they the last active member of their own role
// on any of these" (userManagementService's deactivate/change-role guards,
// system-wide unlike projectService's own Project-scoped removeMember
// check). `COMPLETED`/`CANCELLED` Projects are excluded - the same scoping
// ADR 0017 point 7's `ADD_PMO` task already uses, since neither needs this
// role to still be present.
export function findActiveProjectsForUser(userId: string, db: Db = prisma) {
  return db.projectMember.findMany({
    where: { userId, project: { status: "ACTIVE" } },
    select: { project: { select: { id: true, code: true, name: true } } },
  });
}

export function create(data: Prisma.ProjectMemberCreateInput, db: Db = prisma) {
  return db.projectMember.create({ data, include: memberInclude });
}

export function remove(projectId: string, userId: string, db: Db = prisma) {
  return db.projectMember.delete({ where: { projectId_userId: { projectId, userId } } });
}

export function createHistoryEntry(
  data: Prisma.ProjectMemberHistoryCreateInput,
  db: Db = prisma,
) {
  return db.projectMemberHistory.create({ data });
}
