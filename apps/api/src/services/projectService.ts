import type { Prisma, UserRole } from "@prisma/client";
import * as projectMemberRepository from "../repositories/projectMemberRepository";
import * as projectRepository from "../repositories/projectRepository";
import * as protoWorkRepository from "../repositories/protoWorkRepository";
import * as userRepository from "../repositories/userRepository";
import { prisma } from "../repositories/prismaClient";
import * as notificationService from "./notificationService";
import type { Actor } from "./tokenService";
import * as visibility from "./visibility";
import { ConflictError, NotFoundError, ValidationError } from "./errors";

export interface CreateProjectInput {
  name: string;
  productName: string;
  productCategory?: string;
  /** ADR 0017: required when the creating actor is ADMIN (validated as an
   * active PMO below) - ignored when a PMO creates, since their own
   * creator auto-add already makes them the Project's first PMO member. */
  pmoUserId?: string;
}

// createdById is always the authenticated actor - unlike Product.ownerId in
// the old module, the SOP doesn't describe creating a Project on someone
// else's behalf, so there's no separate id to validate against `users`.
export async function createProject(actor: Actor, input: CreateProjectInput) {
  let pmoUserId: string | undefined;
  if (actor.role === "ADMIN") {
    // ADR 0017: SOP Stage 1's owner is PMO - a Project should never exist,
    // even briefly, coordinated by nobody. ADMIN's own creator auto-add
    // below is a roster/audit record (ADMIN is still see-all), not a
    // substitute for a real PMO member.
    if (!input.pmoUserId) {
      throw new ValidationError("pmoUserId is required when an ADMIN creates a Project");
    }
    const pmo = await userRepository.findSafeById(input.pmoUserId);
    if (!pmo || pmo.role !== "PMO" || !pmo.isActive) {
      throw new ValidationError("pmoUserId must be an active PMO");
    }
    pmoUserId = input.pmoUserId;
  }

  const project = await projectRepository.create({
    name: input.name,
    productName: input.productName,
    productCategory: input.productCategory,
    createdBy: { connect: { id: actor.id } },
  });

  // ADR 0013: the creator is always a member of their own Project, even
  // though PMO/ADMIN already see every Project regardless (layer A) - this
  // is a roster/audit record, not a visibility grant, and happens for every
  // creator (PMO or ADMIN - projectRoutes allows both), not just PMO.
  // ADR 0017: when an ADMIN creates one, the chosen PMO is added in the same
  // transaction as that auto-add, so the Project never has a moment with a
  // creator-only roster entry and no real PMO member.
  if (pmoUserId) {
    await prisma.$transaction(async (tx) => {
      await addMemberRowInTx(tx, project.id, actor.id, actor.id);
      await addMemberRowInTx(tx, project.id, pmoUserId, actor.id);
    });
  } else {
    await addMemberRow(project.id, actor.id, actor.id);
  }

  return project;
}

export async function listProjects(actor: Actor) {
  const projectIds = await visibility.visibleProjectIds(actor);
  return projectRepository.findMany(projectIds === null ? {} : { id: { in: projectIds } });
}

export async function getProject(actor: Actor, id: string) {
  await visibility.assertProjectVisible(actor, id);
  const project = await projectRepository.findById(id);
  if (!project) {
    throw new NotFoundError(`Project ${id} not found`);
  }
  return project;
}

// ---------------------------------------------------------------------------
// Membership (ADR 0013, layer A). Read is open to anyone who can see the
// Project; add/remove are PMO/ADMIN-only, enforced by the route.
// ---------------------------------------------------------------------------

async function addMemberRowInTx(tx: Prisma.TransactionClient, projectId: string, userId: string, addedById: string) {
  const member = await projectMemberRepository.create(
    {
      project: { connect: { id: projectId } },
      user: { connect: { id: userId } },
      addedBy: { connect: { id: addedById } },
    },
    tx,
  );
  await projectMemberRepository.createHistoryEntry(
    {
      project: { connect: { id: projectId } },
      user: { connect: { id: userId } },
      action: "ADDED",
      by: { connect: { id: addedById } },
    },
    tx,
  );

  const project = await projectRepository.findCodeAndName(projectId, tx);
  if (project) {
    await notificationService.notifyMemberAdded(tx, addedById, projectId, project.code, userId);
  }

  return member;
}

async function addMemberRow(projectId: string, userId: string, addedById: string) {
  return prisma.$transaction((tx) => addMemberRowInTx(tx, projectId, userId, addedById));
}

export async function listMembers(actor: Actor, projectId: string) {
  await visibility.assertProjectVisible(actor, projectId);
  return projectMemberRepository.findByProject(projectId);
}

// Roles that already see every Project regardless of membership (ADR 0013) -
// adding one as a member would be a no-op roster entry with no visibility
// effect, so the picker (and this check) excludes them.
function isMembershipEligibleRole(role: UserRole): boolean {
  return !visibility.canSeeAllProjects(role);
}

export async function addMember(actor: Actor, projectId: string, targetUserId: string) {
  await visibility.assertProjectVisible(actor, projectId);

  const target = await userRepository.findSafeById(targetUserId);
  if (!target) {
    throw new NotFoundError(`User ${targetUserId} not found`);
  }
  if (!target.isActive) {
    throw new ValidationError("Only active users can be added to a Project");
  }
  if (!isMembershipEligibleRole(target.role)) {
    throw new ValidationError(`${target.role} already sees every Project and cannot be added as a member`);
  }
  if (await visibility.isProjectMember(projectId, targetUserId)) {
    throw new ConflictError(`${target.name} is already a member of this Project`);
  }

  return addMemberRow(projectId, targetUserId, actor.id);
}

// N7: the SOP's Stage 5 (step 21) names a specific person - "the assigned
// merchandiser updates the work record" - so removing them from the Team
// while they're still responsible for an uncompleted Proto Work in this
// Project would leave that record with nobody who can act on it. PMO must
// reassign the Proto Work first; the old assignment stays in
// ProtoWorkDeliveryConfirmation/the audit trail either way - reassigning
// doesn't erase who did it before.
async function assertNotResponsibleForUnfinishedWork(projectId: string, targetUserId: string) {
  const assigned = await protoWorkRepository.findManyAssignedTo(targetUserId, [projectId]);
  if (assigned.length === 0) return;

  const codes = assigned.map((pw) => pw.code).join(", ");
  throw new ConflictError(
    `Cannot remove this member - they are still the assigned Merchandiser on an uncompleted Proto Work ` +
      `(${codes}). Reassign it to someone else first.`,
  );
}

// ADR 0017: the last active PMO member of a Project can't be removed from
// *its membership* - by anyone, including themselves or an ADMIN - mirroring
// ADR 0011 point 4's own "can't leave zero active admins" invariant, which
// likewise doesn't exempt ADMIN. Another PMO must be added first. Narrower
// than (and built ahead of, same as N7 was) the system-wide deactivate/
// role-change version of this rule, which N8 (#40) delivers.
//
// Takes `tx`, not the bare `prisma` client, and must run after `removeMember`
// locks the Project row - found in code review: without that lock, two
// concurrent removals of two *different* PMOs on the same two-PMO Project
// could both read "2 active PMOs" before either DELETE commits, and both
// proceed, leaving zero. The lock serializes the two transactions so the
// second one's count is re-read after the first's removal has landed.
async function assertNotLastPmo(tx: Prisma.TransactionClient, projectId: string, targetUserId: string) {
  const target = await userRepository.findSafeById(targetUserId, tx);
  if (!target || target.role !== "PMO" || !target.isActive) return;

  const activePmoIds = await projectMemberRepository.findUserIdsByProjectAndRole(projectId, "PMO", tx);
  if (activePmoIds.length <= 1) {
    throw new ConflictError(
      "Cannot remove this member - they are the only active PMO on this Project. Add another PMO first.",
    );
  }
}

export async function removeMember(actor: Actor, projectId: string, targetUserId: string) {
  await visibility.assertProjectVisible(actor, projectId);

  if (!(await visibility.isProjectMember(projectId, targetUserId))) {
    throw new NotFoundError(`${targetUserId} is not a member of this Project`);
  }

  await assertNotResponsibleForUnfinishedWork(projectId, targetUserId);

  const project = await projectRepository.findCodeAndName(projectId);

  return prisma.$transaction(async (tx) => {
    // Serializes concurrent removals on this same Project - same
    // lock-then-recheck pattern techPackService.createTechPack already uses.
    await projectRepository.lockById(projectId, tx);
    await assertNotLastPmo(tx, projectId, targetUserId);

    await projectMemberRepository.remove(projectId, targetUserId, tx);
    await projectMemberRepository.createHistoryEntry(
      {
        project: { connect: { id: projectId } },
        user: { connect: { id: targetUserId } },
        action: "REMOVED",
        by: { connect: { id: actor.id } },
      },
      tx,
    );

    if (project) {
      await notificationService.notifyMemberRemoved(tx, actor.id, project.code, targetUserId);
    }
  });
}

// The "other direction" (Users page): a user's own membership list.
export function listProjectsForUser(userId: string) {
  return projectMemberRepository.findProjectsForUser(userId);
}

// The member-add picker's candidate list (ADR 0013).
export async function listMembershipCandidates(actor: Actor, projectId: string) {
  await visibility.assertProjectVisible(actor, projectId);
  const currentMembers = await projectMemberRepository.findByProject(projectId);
  const currentMemberIds = currentMembers.map((m) => m.userId);
  return userRepository.findMembershipCandidates([...visibility.SEE_ALL_ROLES], currentMemberIds);
}
