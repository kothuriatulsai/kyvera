import { Prisma, type UserRole } from "@prisma/client";
import * as projectMemberRepository from "../repositories/projectMemberRepository";
import * as projectRepository from "../repositories/projectRepository";
import * as projectStatusHistoryRepository from "../repositories/projectStatusHistoryRepository";
import * as techPackRepository from "../repositories/techPackRepository";
import * as protoRequestRepository from "../repositories/protoRequestRepository";
import * as protoWorkRepository from "../repositories/protoWorkRepository";
import * as qualityOrderRepository from "../repositories/qualityOrderRepository";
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
  const projects = await projectRepository.findMany(projectIds === null ? {} : { id: { in: projectIds } });
  // ADR 0018 (D1): `canDelete` is true only if zero TechPack rows exist for
  // this Project, ever.
  return Promise.all(
    projects.map(async (project) => ({
      ...project,
      canDelete: !(await techPackRepository.existsForProject(project.id)),
    })),
  );
}

export async function getProject(actor: Actor, id: string) {
  await visibility.assertProjectVisible(actor, id);
  const project = await projectRepository.findById(id);
  if (!project) {
    throw new NotFoundError(`Project ${id} not found`);
  }
  return { ...project, canDelete: !(await techPackRepository.existsForProject(id)) };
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
  await visibility.assertProjectActive(projectId);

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
// ADR 0020 amendment (point 4): widened to also catch an open Quality
// Order (or an APPROVED one with an incomplete Shipping) this user is
// assigned to in this Project, through QualityOrder's own independent
// assignedMerchandiserId - the same gap `userManagementService`'s own
// `merchandiserConsequence` closes for the system-wide deactivate/
// change-role path.
export async function assertNotResponsibleForUnfinishedWork(projectId: string, targetUserId: string) {
  const [assignedProtoWorks, assignedQualityOrders] = await Promise.all([
    protoWorkRepository.findManyAssignedTo(targetUserId, [projectId]),
    qualityOrderRepository.findManyAssignedTo(targetUserId, [projectId]),
  ]);
  if (assignedProtoWorks.length === 0 && assignedQualityOrders.length === 0) return;

  const parts: string[] = [];
  if (assignedProtoWorks.length > 0) {
    parts.push(`an uncompleted Proto Work (${assignedProtoWorks.map((pw) => pw.code).join(", ")})`);
  }
  if (assignedQualityOrders.length > 0) {
    parts.push(`an open Quality Order (${assignedQualityOrders.map((qo) => qo.code).join(", ")})`);
  }
  throw new ConflictError(
    `Cannot remove this member - they are still the assigned Merchandiser on ${parts.join(" and ")}. Reassign it to someone else first.`,
    {
      ...(assignedProtoWorks.length > 0
        ? { protoWorks: assignedProtoWorks.map((pw) => ({ id: pw.id, code: pw.code })) }
        : {}),
      ...(assignedQualityOrders.length > 0
        ? { qualityOrders: assignedQualityOrders.map((qo) => ({ id: qo.id, code: qo.code })) }
        : {}),
    },
  );
}

// ADR 0019 (N8): generalizes ADR 0017's own `assertNotLastPmo` - PMO
// (unconditionally needed, row 2), PRODUCT_DESIGNER (row 3) and ENGINEERING
// (row 4) each get the same "last active member of this role on this
// Project" check, differing only in whether the role is unconditionally
// needed (PMO) or needed only while a matching Tech Pack condition holds
// (Product Designer/Engineering - see techPackRepository's own
// `hasUnapprovedActiveTechPack`/`hasUnconfirmedLatestVersion`).
const ROLE_STILL_NEEDED: Partial<
  Record<UserRole, (projectId: string, tx: Prisma.TransactionClient) => Promise<boolean>>
> = {
  PRODUCT_DESIGNER: (projectId, tx) => techPackRepository.hasUnapprovedActiveTechPack(projectId, tx),
  ENGINEERING: (projectId, tx) => techPackRepository.hasUnconfirmedLatestVersion(projectId, tx),
};

// Takes `tx`, not the bare `prisma` client, and must run after `removeMember`
// locks the Project row - found in code review (ADR 0017): without that
// lock, two concurrent removals of two *different* members of the same role
// on the same two-member Project could both read "2 active" before either
// DELETE commits, and both proceed, leaving zero. The lock serializes the
// two transactions so the second one's count is re-read after the first's
// removal has landed.
async function assertNotLastActiveRoleMemberInProject(
  tx: Prisma.TransactionClient,
  projectId: string,
  targetUserId: string,
  project: { code: string; name: string } | null,
) {
  const target = await userRepository.findSafeById(targetUserId, tx);
  if (!target || !target.isActive) return;
  if (target.role !== "PMO" && !(target.role in ROLE_STILL_NEEDED)) return;

  const activeIds = await projectMemberRepository.findUserIdsByProjectAndRole(projectId, target.role, tx);
  if (activeIds.length > 1) return;

  if (target.role !== "PMO") {
    const stillNeeded = await ROLE_STILL_NEEDED[target.role]!(projectId, tx);
    if (!stillNeeded) return;
  }

  throw new ConflictError(
    `Cannot remove this member - they are the only active ${target.role} on this Project. ` +
      `Add another ${target.role} first.`,
    project ? { projects: [{ id: projectId, code: project.code, name: project.name }] } : undefined,
  );
}

export async function removeMember(actor: Actor, projectId: string, targetUserId: string) {
  await visibility.assertProjectVisible(actor, projectId);
  await visibility.assertProjectActive(projectId);

  if (!(await visibility.isProjectMember(projectId, targetUserId))) {
    throw new NotFoundError(`${targetUserId} is not a member of this Project`);
  }

  await assertNotResponsibleForUnfinishedWork(projectId, targetUserId);

  const project = await projectRepository.findCodeAndName(projectId);

  return prisma.$transaction(async (tx) => {
    // Serializes concurrent removals on this same Project - same
    // lock-then-recheck pattern techPackService.createTechPack already uses.
    await projectRepository.lockById(projectId, tx);
    await assertNotLastActiveRoleMemberInProject(tx, projectId, targetUserId, project);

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

// ---------------------------------------------------------------------------
// ADR 0018 (D1): delete vs. cancel/void.
// ---------------------------------------------------------------------------

export interface CancelProjectInput {
  reason: string;
}

// Generalizes TechPack's void shape to Project. Blocked while any unconfirmed
// Proto Request, uncompleted Proto Work, or (ADR 0020 amendment, below) open
// Quality Order/incomplete Shipping exists - a Tech Pack still being
// designed/reviewed is purely internal and can be abandoned freely, but a
// confirmed manufacturer order, active Proto Work, or open Stage 6 record is
// an external commitment that has to be properly closed out first, not
// vanished out from under whoever's relying on it. No cascade: a still-open
// TechPack review is simply left exactly as it is, frozen, not auto-voided.
//
// ADR 0020 amendment to this rule (same "a later ADR amends an earlier one
// in its own text" convention ADR 0017 used against ADR 0013, ADR 0020
// point 4 used against ADR 0019): Slice C adds a QualityOrder/Shipping that
// can exist on a Project whose own ProtoWork is already COMPLETED (and so
// no longer blocks cancellation on its own) - a cancelled Project's freeze
// (assertProjectActive) would otherwise silently strand an open Quality
// Order (a QA inspector engaged, awaiting sign-off) or an unshipped,
// APPROVED one (a shipment about to be booked) exactly the way this guard
// already exists to prevent for Proto Requests/Proto Work. `qualityOrderRepository.
// findManyOpenByProject` already unifies both "not APPROVED yet" and
// "APPROVED but its Shipping isn't completed" into one "still open" query
// (ADR 0020 point 4's own `openWhere`), so one more check covers both cases.
export async function cancelProject(actor: Actor, projectId: string, input: CancelProjectInput) {
  await visibility.assertProjectVisible(actor, projectId);
  await visibility.assertProjectActive(projectId);

  const reason = input.reason.trim();
  if (reason === "") {
    throw new ValidationError("reason is required");
  }

  const [unconfirmed, uncompleted, openQualityOrders] = await Promise.all([
    protoRequestRepository.findManyUnconfirmedByProject(projectId),
    protoWorkRepository.findManyUncompletedByProject(projectId),
    qualityOrderRepository.findManyOpenByProject(projectId),
  ]);
  if (unconfirmed.length > 0 || uncompleted.length > 0 || openQualityOrders.length > 0) {
    const parts: string[] = [];
    if (unconfirmed.length > 0) {
      parts.push(`unconfirmed Proto Request(s) (${unconfirmed.map((p) => p.code).join(", ")})`);
    }
    if (uncompleted.length > 0) {
      parts.push(`uncompleted Proto Work (${uncompleted.map((p) => p.code).join(", ")})`);
    }
    if (openQualityOrders.length > 0) {
      parts.push(`open Quality Order(s) (${openQualityOrders.map((q) => q.code).join(", ")})`);
    }
    throw new ConflictError(`Cannot cancel this Project - it still has ${parts.join(" and ")}`);
  }

  // ADR 0014: the update and its notification happen in the same
  // transaction, same as every other event in this codebase.
  const project = await prisma.$transaction(async (tx) => {
    const cancelled = await projectRepository.cancel(projectId, { cancelledById: actor.id, cancelReason: reason }, tx);
    await projectStatusHistoryRepository.create(
      {
        project: { connect: { id: projectId } },
        action: "CANCELLED",
        reason,
        by: { connect: { id: actor.id } },
      },
      tx,
    );
    await notificationService.notifyProjectCancelled(tx, actor, projectId, cancelled.code);
    return cancelled;
  });

  return { ...project, canDelete: !(await techPackRepository.existsForProject(projectId)) };
}

export interface ReopenProjectInput {
  reason: string;
}

/**
 * ADR 0018 (D1): undoes a cancellation. ADMIN only - narrower than cancel's
 * own PMO-or-ADMIN gate, since this is a correction/override, not a routine
 * planning action. The cancellation itself is never lost even though
 * `cancelReason`/`cancelledById`/`cancelledAt` are cleared back to null -
 * `ProjectStatusHistory` keeps both the CANCELLED and this REOPENED event
 * forever, so a Project cancelled and reopened more than once still has
 * every cycle's own reason on record.
 */
export async function reopenProject(actor: Actor, projectId: string, input: ReopenProjectInput) {
  await visibility.assertProjectVisible(actor, projectId);

  const reason = input.reason.trim();
  if (reason === "") {
    throw new ValidationError("reason is required");
  }

  const project = await projectRepository.findById(projectId);
  if (!project) {
    throw new NotFoundError(`Project ${projectId} not found`);
  }
  if (project.status !== "CANCELLED") {
    throw new ConflictError(`Project ${project.code} is not cancelled`);
  }

  const reopened = await prisma.$transaction(async (tx) => {
    const updated = await projectRepository.reopen(projectId, tx);
    await projectStatusHistoryRepository.create(
      {
        project: { connect: { id: projectId } },
        action: "REOPENED",
        reason,
        by: { connect: { id: actor.id } },
      },
      tx,
    );
    await notificationService.notifyProjectReopened(tx, actor, projectId, updated.code);
    return updated;
  });

  return { ...reopened, canDelete: !(await techPackRepository.existsForProject(projectId)) };
}

// Hard delete, allowed only if zero TechPack rows exist for this Project,
// ever - clears the creator's own membership bookkeeping (ADR 0013 always
// adds it) in the same transaction. The schema's own onDelete: Restrict
// stays as a backstop only - see the ADR.
export async function deleteProject(actor: Actor, projectId: string): Promise<void> {
  await visibility.assertProjectVisible(actor, projectId);

  if (await techPackRepository.existsForProject(projectId)) {
    throw new ConflictError("This Project has history and cannot be deleted - cancel it instead");
  }

  try {
    await prisma.$transaction((tx) => projectRepository.removeWithMembership(projectId, tx));
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new NotFoundError(`Project ${projectId} not found`);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      throw new ConflictError("This Project has history and cannot be deleted - cancel it instead");
    }
    throw err;
  }
}
