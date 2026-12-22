import { Prisma, type UserRole } from "@prisma/client";
import * as userRepository from "../repositories/userRepository";
import * as projectMemberRepository from "../repositories/projectMemberRepository";
import * as protoWorkRepository from "../repositories/protoWorkRepository";
import * as protoWorkAssignmentHistoryRepository from "../repositories/protoWorkAssignmentHistoryRepository";
import * as forcedDeactivationRepository from "../repositories/forcedDeactivationRepository";
import * as qualityOrderRepository from "../repositories/qualityOrderRepository";
import * as techPackRepository from "../repositories/techPackRepository";
import { prisma } from "../repositories/prismaClient";
import { normalizeEmail } from "./authService";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError, type ConflictDetails } from "./errors";
import * as notificationService from "./notificationService";
import { generateTemporaryPassword, hashPassword } from "./passwordService";
import * as sessionService from "./sessionService";
import type { Actor } from "./tokenService";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;

export interface CreateUserInput {
  name: string;
  email: string;
  role: UserRole;
}

/**
 * ADR 0010/0011: the only way a user row gets created now. Admin-only -
 * enforced by the route, not here. Generates a one-time temporary password
 * the same way `resetPassword` does, rather than taking one from the admin -
 * an admin-chosen password would mean the admin knows a password the new
 * user might reuse elsewhere. Sets `mustChangePassword`, same as a reset,
 * and stamps `passwordChangedAt` at creation (not just on reset), so every
 * account's "is this token older than the last known password" check has a
 * real value to compare against, never null except for the handful of users
 * seeded before this feature existed.
 */
export async function createUser(input: CreateUserInput) {
  const email = normalizeEmail(input.email);
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    throw new ValidationError("email must be a valid email address");
  }

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);

  try {
    const user = await userRepository.create({
      name: input.name.trim(),
      email,
      role: input.role,
      passwordHash,
      passwordChangedAt: new Date(),
      mustChangePassword: true,
    });
    return { user: await withCanDelete(user), temporaryPassword };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new ConflictError("A user with that email already exists");
    }
    throw err;
  }
}

// ADR 0018 (D1, N4): `canDelete` is true only if zero rows exist across
// every history-bearing relation `userRepository.hasHistory` checks -
// almost never true past day one. Not the schema's own `onDelete:
// Restrict`'s problem to solve here - this is the up-front check the ADR's
// general rule asks for, so the web app never offers a Delete button that
// would 409.
async function withCanDelete<T extends { id: string }>(user: T): Promise<T & { canDelete: boolean }> {
  return { ...user, canDelete: !(await userRepository.hasHistory(user.id)) };
}

export async function listUsers() {
  const users = await userRepository.findMany();
  return Promise.all(users.map(withCanDelete));
}

async function requireUser(id: string) {
  const user = await userRepository.findSafeById(id);
  if (!user) {
    throw new NotFoundError(`User ${id} not found`);
  }
  return user;
}

/**
 * The system must always have someone who can manage users: never let the
 * active-admin count reach zero. Reachable in practice only through
 * `changeRole` (an admin demoting themselves while they're the only one
 * active) - see the comment on `deactivateUser`'s call for why that one is
 * currently just a safety net.
 */
async function assertNotLastActiveAdmin(user: { role: UserRole; isActive: boolean }) {
  if (user.role === "ADMIN" && user.isActive && (await userRepository.countActiveAdmins()) <= 1) {
    throw new ConflictError("Cannot remove the last active admin");
  }
}

// ---------------------------------------------------------------------------
// ADR 0019 (N8): system-wide "would this strand a responsibility" checks -
// deactivating, role-changing, or (for MANAGEMENT only) deleting a user who
// is still the last active holder of one. `removeMember`'s own, Project-
// scoped version of the PMO/Product-Designer/Engineering check lives in
// projectService.ts (one Project, no override, same as this file's own
// change-role path); this is the wider, multi-Project/system-wide version
// deactivation needs, since a user can be the last one of their role on
// several Projects, or the last active Management user company-wide, at
// once.
//
// Remove-from-Team and change-role stay flat, unconditional blocks (no
// override exists for either) - only deactivation gets the "Deactivate
// anyway" override below, because deactivation is also this system's only
// way to lock out a departed employee's account immediately, and that
// security need outranks the workflow tidiness of never leaving a Project
// short a role. Delete's own Management check (further below) is
// deliberately not part of this shared computation - it's unconditional too,
// but for a different reason (irreversible, nothing to create a safety net
// out of afterward), not something `force` can ever bypass.
// ---------------------------------------------------------------------------

interface ResponsibilityConsequence {
  message: string;
  details: ConflictDetails;
}

const PROJECT_ROLE_CONDITIONS: Partial<Record<UserRole, (projectId: string) => Promise<boolean>>> = {
  PRODUCT_DESIGNER: (projectId) => techPackRepository.hasUnapprovedActiveTechPack(projectId),
  ENGINEERING: (projectId) => techPackRepository.hasUnconfirmedLatestVersion(projectId),
};

// N7/N4's own original check - every uncompleted Proto Work still assigned
// to this user, anywhere. ADR 0020 amendment (point 4): widened to also
// catch an open Quality Order (or an APPROVED one with an incomplete
// Shipping) assigned to this user through its *own* independent
// assignedMerchandiserId - a Merchandiser can be deactivated/role-changed
// after their Proto Work completes without this, otherwise stranding an
// open Stage 6 record with nobody who can act on it. Same "a later ADR
// amends an earlier one in its own text" convention as ADR 0020's own
// amendment to ADR 0017/0018.
async function merchandiserConsequence(targetId: string): Promise<ResponsibilityConsequence | null> {
  const [assignedProtoWorks, assignedQualityOrders] = await Promise.all([
    protoWorkRepository.findManyAssignedTo(targetId, null),
    qualityOrderRepository.findManyAssignedTo(targetId, null),
  ]);
  if (assignedProtoWorks.length === 0 && assignedQualityOrders.length === 0) return null;

  const parts: string[] = [];
  if (assignedProtoWorks.length > 0) {
    parts.push(`an uncompleted Proto Work (${assignedProtoWorks.map((pw) => pw.code).join(", ")})`);
  }
  if (assignedQualityOrders.length > 0) {
    parts.push(`an open Quality Order (${assignedQualityOrders.map((qo) => qo.code).join(", ")})`);
  }
  return {
    message: `still the assigned Merchandiser on ${parts.join(" and ")}`,
    details: {
      ...(assignedProtoWorks.length > 0
        ? { protoWorks: assignedProtoWorks.map((pw) => ({ id: pw.id, code: pw.code })) }
        : {}),
      ...(assignedQualityOrders.length > 0
        ? { qualityOrders: assignedQualityOrders.map((qo) => ({ id: qo.id, code: qo.code })) }
        : {}),
    },
  };
}

// PMO/PRODUCT_DESIGNER/ENGINEERING: every ACTIVE Project where this user is
// the only active member of their own role, and (for Product Designer/
// Engineering only) that role is still needed there.
async function lastActiveRoleMemberConsequence(
  targetId: string,
  role: UserRole,
): Promise<ResponsibilityConsequence | null> {
  const candidates = await projectMemberRepository.findActiveProjectsForUser(targetId);
  const condition = PROJECT_ROLE_CONDITIONS[role];
  const affected: { id: string; code: string; name: string }[] = [];
  for (const { project } of candidates) {
    const activeIds = await projectMemberRepository.findUserIdsByProjectAndRole(project.id, role);
    if (activeIds.length > 1) continue;
    if (condition && !(await condition(project.id))) continue;
    affected.push(project);
  }
  if (affected.length === 0) return null;
  const codes = affected.map((p) => p.code).join(", ");
  return {
    message: `the only active ${role} on Project(s) ${codes}`,
    details: { projects: affected },
  };
}

// MANAGEMENT: company-wide, not Project-scoped at all - `decide` has no
// ADMIN carve-in either (ADR 0009), so zero active Management users is the
// same "nobody left who can do this at all" class of problem ADR 0011
// already solved for ADMIN.
async function lastActiveManagementConsequence(
  targetId: string,
  role: UserRole,
): Promise<ResponsibilityConsequence | null> {
  if (role !== "MANAGEMENT") return null;
  const count = await userRepository.countActiveByRole("MANAGEMENT");
  if (count > 1) return null;
  return {
    message: "the only active MANAGEMENT user - no Tech Pack can be decided until one exists again",
    details: {},
  };
}

async function responsibilityConsequences(targetId: string, role: UserRole): Promise<ResponsibilityConsequence[]> {
  const results = await Promise.all([
    role === "MERCHANDISER" ? merchandiserConsequence(targetId) : Promise.resolve(null),
    role === "PMO" || role === "PRODUCT_DESIGNER" || role === "ENGINEERING"
      ? lastActiveRoleMemberConsequence(targetId, role)
      : Promise.resolve(null),
    lastActiveManagementConsequence(targetId, role),
  ]);
  return results.filter((c): c is ResponsibilityConsequence => c !== null);
}

function mergeDetails(consequences: ResponsibilityConsequence[]): ConflictDetails {
  const projects = consequences.flatMap((c) => c.details.projects ?? []);
  const protoWorks = consequences.flatMap((c) => c.details.protoWorks ?? []);
  const qualityOrders = consequences.flatMap((c) => c.details.qualityOrders ?? []);
  return {
    ...(projects.length > 0 ? { projects } : {}),
    ...(protoWorks.length > 0 ? { protoWorks } : {}),
    ...(qualityOrders.length > 0 ? { qualityOrders } : {}),
  };
}

function consequencesMessage(action: string, consequences: ResponsibilityConsequence[]): string {
  return `Cannot ${action} - they are ${consequences.map((c) => c.message).join("; ")}.`;
}

// Change-role stays a flat block, no override - see this section's own
// opening comment for why that differs from deactivation.
export async function changeRole(targetId: string, role: UserRole) {
  const user = await requireUser(targetId);
  if (role !== "ADMIN") {
    await assertNotLastActiveAdmin(user);
  }
  if (role !== user.role) {
    const consequences = await responsibilityConsequences(targetId, user.role);
    if (consequences.length > 0) {
      throw new ConflictError(
        consequencesMessage("change this user's role", consequences),
        mergeDetails(consequences),
      );
    }
  }
  return withCanDelete(await userRepository.updateRole(targetId, role));
}

/**
 * ADR 0019 (N8): without `force`, blocks exactly like `changeRole` does -
 * same consequence computation, same 409. With `force: true`, after
 * recomputing the consequences itself (never trusting whatever the client
 * echoes back), atomically creates the matching safety-net state and
 * records a `ForcedDeactivation` audit row before deactivating:
 * - Merchandiser: every uncompleted Proto Work resets to `QUEUED`
 *   (assignment history kept via `ProtoWorkAssignmentHistory`), and that
 *   Project's PMO members are notified.
 * - PMO/Product Designer/Engineering/Management: no state to write at all -
 *   `ADD_PMO`/`ADD_PRODUCT_DESIGNER`/`ADD_ENGINEER`/the Management-
 *   unavailable task are all computed live from current `isActive` state,
 *   so they simply start appearing the instant this deactivation commits.
 */
export async function deactivateUser(actor: Actor, targetId: string, force = false) {
  if (actor.id === targetId) {
    throw new ForbiddenError("You may not deactivate your own account");
  }
  const user = await requireUser(targetId);
  // Defense in depth, not currently reachable: the actor must themselves be
  // an active admin to get past `requireRole("ADMIN")`, so whenever actor !=
  // target, at least one active admin (the actor) always remains after this
  // - the only way deactivation could zero out admins is self-deactivation,
  // already blocked above. Kept in case that changes (e.g. a future "admin
  // deactivates on someone's behalf" path that doesn't require being active).
  await assertNotLastActiveAdmin(user);

  const consequences = await responsibilityConsequences(targetId, user.role);
  if (consequences.length > 0 && !force) {
    throw new ConflictError(
      consequencesMessage("deactivate this user", consequences) +
        ' Confirm "Deactivate anyway" to proceed - the Project(s)/Proto Work/Quality Order above will be flagged or reassigned automatically.',
      mergeDetails(consequences),
    );
  }

  const deactivated = await prisma.$transaction(async (tx) => {
    if (consequences.length > 0) {
      const merchandiserProtoWorks = consequences.find((c) => c.details.protoWorks)?.details.protoWorks ?? [];
      for (const pw of merchandiserProtoWorks) {
        await protoWorkAssignmentHistoryRepository.create(
          {
            protoWork: { connect: { id: pw.id } },
            merchandiser: { connect: { id: targetId } },
            action: "UNASSIGNED",
            by: { connect: { id: actor.id } },
          },
          tx,
        );
        const reset = await protoWorkRepository.resetToQueued(pw.id, tx);
        await notificationService.notifyProtoWorkReassignmentNeeded(tx, actor, pw.id, pw.code, reset.projectId);
      }

      // ADR 0020 point 4: no reset here - there's no "unassigned"
      // QualityOrderStatus to put the row back into the way resetToQueued
      // does for a ProtoWork, so `QualityOrder.assignedMerchandiserId` is
      // left exactly as it is (the live REASSIGN_MERCHANDISER task is what
      // surfaces the gap, computed from `isActive`, not from this reset).
      // Re-queried fresh here, inside the transaction, same "recompute,
      // never trust an echo" discipline `force` already uses for the
      // consequence list itself.
      const merchandiserQualityOrders = await qualityOrderRepository.findManyAssignedTo(targetId, null, tx);
      for (const qo of merchandiserQualityOrders) {
        await notificationService.notifyMerchandiserReassignmentNeeded(tx, actor, qo.id, qo.code, qo.projectId);
      }

      await forcedDeactivationRepository.create(
        {
          user: { connect: { id: targetId } },
          deactivatedBy: { connect: { id: actor.id } },
          consequences: consequences.map((c) => c.message).join("; "),
        },
        tx,
      );
    }

    return userRepository.setActive(targetId, false, tx);
  });

  // ADR 0012: ends every session immediately, not just the access tokens
  // already outstanding - resolveActor's isActive check would eventually
  // catch those too, but a refresh could otherwise still mint a fresh one.
  await sessionService.revokeAllForUser(targetId);
  return withCanDelete(deactivated);
}

export async function reactivateUser(targetId: string) {
  await requireUser(targetId);
  return withCanDelete(await userRepository.setActive(targetId, true));
}

/**
 * ADR 0018 (D1, N4): hard delete, allowed only if `canDelete` is true -
 * never reachable for a user who has done anything at all, by design (see
 * `userRepository.hasHistory`). ADMIN-only (matches `/users`'s own gate),
 * can't target yourself (same self-protection as `deactivateUser`), and
 * the last-active-admin guard applies here too - deleting the only active
 * admin would be exactly as bad as deactivating them.
 *
 * ADR 0019 (N8): the last active MANAGEMENT user can never be deleted,
 * `force` or not - unlike deactivation, delete is irreversible and leaves
 * nothing to create a safety net out of afterward; "deactivate instead" is
 * always the available escape hatch here, same as every other
 * `canDelete`-gated entity in this codebase.
 */
export async function deleteUser(actorId: string, targetId: string): Promise<void> {
  if (actorId === targetId) {
    throw new ForbiddenError("You may not delete your own account");
  }
  const user = await requireUser(targetId);
  await assertNotLastActiveAdmin(user);

  const managementConsequence = await lastActiveManagementConsequence(targetId, user.role);
  if (managementConsequence) {
    throw new ConflictError(`Cannot delete this user - they are ${managementConsequence.message}. Deactivate instead.`);
  }

  if (await userRepository.hasHistory(targetId)) {
    throw new ConflictError(`${user.name} has history and cannot be deleted - deactivate instead`);
  }

  try {
    await prisma.$transaction((tx) => userRepository.remove(targetId, tx));
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new NotFoundError(`User ${targetId} not found`);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      throw new ConflictError(`${user.name} has history and cannot be deleted - deactivate instead`);
    }
    throw err;
  }
}

/**
 * Generates a one-time temporary password (ADR 0011) rather than taking one
 * from the admin - an admin-chosen password would mean the admin knows the
 * user's real password, not just a placeholder they're forced to replace.
 * Returned once, here, in `temporaryPassword`; nothing persists it in
 * plaintext anywhere, and there's no way to retrieve it again after this
 * call returns - only another reset.
 */
export async function resetPassword(targetId: string) {
  await requireUser(targetId);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const user = await userRepository.updatePassword(targetId, passwordHash, true);
  // ADR 0012: same reasoning as deactivation - a reset must end every
  // session logged in under the old password immediately.
  await sessionService.revokeAllForUser(targetId);
  return { user: await withCanDelete(user), temporaryPassword };
}
