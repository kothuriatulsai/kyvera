import type { Prisma } from "@prisma/client";
import * as notificationRepository from "../repositories/notificationRepository";
import * as projectMemberRepository from "../repositories/projectMemberRepository";
import * as userRepository from "../repositories/userRepository";
import type { Actor } from "./tokenService";
import { NotFoundError } from "./errors";

/**
 * ADR 0014: a stored, append-only event log, written in the same
 * transaction as the action that caused it (every `notify*` below takes
 * `tx`, never the bare `prisma` client, and is always called from inside an
 * existing `prisma.$transaction`). Recipients are resolved per event type -
 * "whose task just changed", per the ADR - and the actor is always
 * excluded, even on top of that. `ADMIN` is never a recipient of a workflow
 * event (mirrors ADR 0009: no ADMIN carve-out on sign-off).
 */

async function notify(
  tx: Prisma.TransactionClient,
  recipientIds: string[],
  actorId: string,
  type:
    | "TECH_PACK_VERSION_UPLOADED"
    | "TECH_PACK_REMARK_ADDED"
    | "TECH_PACK_VERSION_CONFIRMED"
    | "TECH_PACK_VERSION_APPROVED"
    | "TECH_PACK_VERSION_REJECTED"
    | "PROJECT_MEMBER_ADDED"
    | "PROJECT_MEMBER_REMOVED"
    | "MANUFACTURER_ASSIGNED"
    | "PROTO_REQUEST_PO_UPLOADED"
    | "PROTO_WORK_QUEUED"
    | "PROTO_WORK_ASSIGNED"
    | "PROTO_WORK_COMPLETED"
    | "PROJECT_CANCELLED"
    | "PROJECT_REOPENED"
    | "TECH_PACK_CANCELLED"
    | "PROTO_WORK_REASSIGNMENT_NEEDED"
    | "QUALITY_ORDER_SUBMITTED"
    | "QUALITY_ORDER_REWORK"
    | "QUALITY_ORDER_APPROVED"
    | "SHIPPING_COMPLETED"
    | "MERCHANDISER_REASSIGNMENT_NEEDED",
  message: string,
  link: string,
) {
  const recipients = [...new Set(recipientIds)].filter((id) => id !== actorId);
  if (recipients.length === 0) return;
  await notificationRepository.createMany(
    recipients.map((recipientId) => ({ recipientId, type, message, link })),
    tx,
  );
}

async function projectMemberIdsByRole(
  tx: Prisma.TransactionClient,
  projectId: string,
  role: "PRODUCT_DESIGNER" | "ENGINEERING" | "FINANCE" | "PMO",
): Promise<string[]> {
  const rows = await projectMemberRepository.findUserIdsByProjectAndRole(projectId, role, tx);
  return rows.map((row) => row.userId);
}

// ADR 0017: MANAGEMENT is the only role left that's still see-all - PMO
// moved to projectMemberIdsByRole above, project-scoped like every other
// non-see-all role's recipients.
async function activeIdsByRole(tx: Prisma.TransactionClient, role: "MANAGEMENT"): Promise<string[]> {
  const rows = await userRepository.findActiveIdsByRole(role, tx);
  return rows.map((row) => row.id);
}

// ADR 0018 (D1): every current member, regardless of role - cancelling a
// Project ends the whole thing for everyone on it, not just whoever owns a
// specific task.
async function allProjectMemberIds(tx: Prisma.TransactionClient, projectId: string): Promise<string[]> {
  const rows = await projectMemberRepository.findByProject(projectId, tx);
  return rows.map((row) => row.userId);
}

// A new TechPack (v1) or a new version on an existing one - Engineering's
// task just appeared.
export async function notifyVersionUploaded(
  tx: Prisma.TransactionClient,
  actor: Actor,
  techPackId: string,
  techPackCode: string,
  projectId: string,
  versionNumber: number,
) {
  const recipients = await projectMemberIdsByRole(tx, projectId, "ENGINEERING");
  await notify(
    tx,
    recipients,
    actor.id,
    "TECH_PACK_VERSION_UPLOADED",
    `${techPackCode} v${versionNumber} is ready for review.`,
    `/tech-packs/${techPackId}`,
  );
}

// Remarks are a two-way thread between Engineering and the Product
// Designer - both sides of the project's team hear about a new one, not
// just the one whose "task" it creates.
export async function notifyRemarkAdded(
  tx: Prisma.TransactionClient,
  actor: Actor,
  techPackId: string,
  techPackCode: string,
  projectId: string,
  versionNumber: number,
) {
  // Sequential, not Promise.all - an interactive transaction holds a single
  // connection, and firing two queries on it concurrently races.
  const engineering = await projectMemberIdsByRole(tx, projectId, "ENGINEERING");
  const designers = await projectMemberIdsByRole(tx, projectId, "PRODUCT_DESIGNER");
  await notify(
    tx,
    [...engineering, ...designers],
    actor.id,
    "TECH_PACK_REMARK_ADDED",
    `New remarks on ${techPackCode} v${versionNumber}.`,
    `/tech-packs/${techPackId}`,
  );
}

// Engineering's confirmation resolves their own task and creates two new
// ones: Management's "Decide", and - since the Product Designer's work on
// this version is done either way - a heads-up for them too.
export async function notifyVersionConfirmed(
  tx: Prisma.TransactionClient,
  actor: Actor,
  techPackId: string,
  techPackCode: string,
  projectId: string,
  versionNumber: number,
) {
  const designers = await projectMemberIdsByRole(tx, projectId, "PRODUCT_DESIGNER");
  const management = await activeIdsByRole(tx, "MANAGEMENT");
  await notify(
    tx,
    [...designers, ...management],
    actor.id,
    "TECH_PACK_VERSION_CONFIRMED",
    `${techPackCode} v${versionNumber} was confirmed by Engineering.`,
    `/tech-packs/${techPackId}`,
  );
}

export async function notifyVersionApproved(
  tx: Prisma.TransactionClient,
  actor: Actor,
  protoRequestId: string,
  techPackCode: string,
  projectId: string,
  versionNumber: number,
) {
  // Sequential, not Promise.all - see notifyRemarkAdded's own comment above.
  const designers = await projectMemberIdsByRole(tx, projectId, "PRODUCT_DESIGNER");
  const pmo = await projectMemberIdsByRole(tx, projectId, "PMO");
  await notify(
    tx,
    [...designers, ...pmo],
    actor.id,
    "TECH_PACK_VERSION_APPROVED",
    `${techPackCode} v${versionNumber} was approved.`,
    `/proto-requests/${protoRequestId}`,
  );
}

// Rejection voids the old TechPack and creates a successor with no
// versions yet - the Designer's "Upload v1" task on it, which this links
// straight to.
export async function notifyVersionRejected(
  tx: Prisma.TransactionClient,
  actor: Actor,
  successorTechPackId: string,
  oldTechPackCode: string,
  projectId: string,
) {
  const designers = await projectMemberIdsByRole(tx, projectId, "PRODUCT_DESIGNER");
  const pmo = await projectMemberIdsByRole(tx, projectId, "PMO");
  await notify(
    tx,
    [...designers, ...pmo],
    actor.id,
    "TECH_PACK_VERSION_REJECTED",
    `${oldTechPackCode} was rejected and needs a new version.`,
    `/tech-packs/${successorTechPackId}`,
  );
}

// Takes a bare actor id, not the full `Actor` - `createProject`'s self-add
// only has the creator's id in scope, not their role, and nothing here
// needs the role (only `notify`'s actor-exclusion does).
export async function notifyMemberAdded(
  tx: Prisma.TransactionClient,
  actorId: string,
  projectId: string,
  projectCode: string,
  targetUserId: string,
) {
  await notify(
    tx,
    [targetUserId],
    actorId,
    "PROJECT_MEMBER_ADDED",
    `You were added to project ${projectCode}.`,
    `/projects/${projectId}`,
  );
}

// No link into the Project - ADR 0013 would 404 it the instant the removed
// user opened it, so this names the Project by code only.
export async function notifyMemberRemoved(
  tx: Prisma.TransactionClient,
  actorId: string,
  projectCode: string,
  targetUserId: string,
) {
  await notify(
    tx,
    [targetUserId],
    actorId,
    "PROJECT_MEMBER_REMOVED",
    `You were removed from project ${projectCode}.`,
    "/",
  );
}

// ---------------------------------------------------------------------------
// Slice B (ADR 0015) - Proto Request Stage 4 / Proto Work Stage 5. Deliberately
// no event for a routine delivery-date reconfirmation (step 22) - it resets
// only the reconfirming merchandiser's own task clock and creates no one
// else's task, the same reasoning ADR 0014 already used to reject notifying
// Management on every version upload.
// ---------------------------------------------------------------------------

// Step 15: Finance's "upload PO" task just appeared.
export async function notifyManufacturerAssigned(
  tx: Prisma.TransactionClient,
  actor: Actor,
  protoRequestId: string,
  protoRequestCode: string,
  projectId: string,
) {
  const finance = await projectMemberIdsByRole(tx, projectId, "FINANCE");
  await notify(
    tx,
    finance,
    actor.id,
    "MANUFACTURER_ASSIGNED",
    `${protoRequestCode}: manufacturer assigned - PO needed.`,
    `/proto-requests/${protoRequestId}`,
  );
}

// Step 17: PMO's "confirm" task just appeared.
export async function notifyPoUploaded(
  tx: Prisma.TransactionClient,
  actor: Actor,
  protoRequestId: string,
  protoRequestCode: string,
  projectId: string,
) {
  const pmo = await projectMemberIdsByRole(tx, projectId, "PMO");
  await notify(
    tx,
    pmo,
    actor.id,
    "PROTO_REQUEST_PO_UPLOADED",
    `${protoRequestCode}: PO uploaded - ready to confirm.`,
    `/proto-requests/${protoRequestId}`,
  );
}

// Step 19: confirming the Proto Request released a ProtoWork to the Work
// Queue - PMO's "assign a merchandiser" task just appeared.
export async function notifyProtoWorkQueued(
  tx: Prisma.TransactionClient,
  actor: Actor,
  protoWorkId: string,
  protoWorkCode: string,
  projectId: string,
) {
  const pmo = await projectMemberIdsByRole(tx, projectId, "PMO");
  await notify(
    tx,
    pmo,
    actor.id,
    "PROTO_WORK_QUEUED",
    `${protoWorkCode} released to the work queue.`,
    `/proto-work/${protoWorkId}`,
  );
}

// Step 20: a single, specific recipient - not a role lookup.
export async function notifyProtoWorkAssigned(
  tx: Prisma.TransactionClient,
  actor: Actor,
  protoWorkId: string,
  protoWorkCode: string,
  merchandiserId: string,
) {
  await notify(
    tx,
    [merchandiserId],
    actor.id,
    "PROTO_WORK_ASSIGNED",
    `You were assigned ${protoWorkCode}.`,
    `/proto-work/${protoWorkId}`,
  );
}

// Step 23/24: Stage 5 finished - PMO's next action is Quality Order (Slice
// C, not modeled yet), but the "whose task just changed" heads-up still
// applies, same as ADR 0014 already notifying on approve/reject even where
// no new task results from those specifically.
export async function notifyProtoWorkCompleted(
  tx: Prisma.TransactionClient,
  actor: Actor,
  protoWorkId: string,
  protoWorkCode: string,
  projectId: string,
) {
  const pmo = await projectMemberIdsByRole(tx, projectId, "PMO");
  await notify(
    tx,
    pmo,
    actor.id,
    "PROTO_WORK_COMPLETED",
    `${protoWorkCode} marked complete.`,
    `/proto-work/${protoWorkId}`,
  );
}

// ADR 0019 (N8): a forced deactivation reset this Proto Work back to
// QUEUED - the reappearing ASSIGN_MERCHANDISER task alone isn't enough
// signal for something this disruptive; the PMO explicitly needs to be
// told why a Proto Work they thought was handled just came back.
export async function notifyProtoWorkReassignmentNeeded(
  tx: Prisma.TransactionClient,
  actor: Actor,
  protoWorkId: string,
  protoWorkCode: string,
  projectId: string,
) {
  const pmo = await projectMemberIdsByRole(tx, projectId, "PMO");
  await notify(
    tx,
    pmo,
    actor.id,
    "PROTO_WORK_REASSIGNMENT_NEEDED",
    `${protoWorkCode} needs a new Merchandiser - the previously assigned one was deactivated.`,
    `/proto-work/${protoWorkId}`,
  );
}

// ---------------------------------------------------------------------------
// Slice C (ADR 0020) - Quality Order (Stage 6) / Shipping. Deliberately no
// event for QA-resource assignment or inspection-result entry (same
// "working data, not a handoff" reasoning ADR 0015 already applied to
// delivery-date reconfirmations/chat updates), nor for a single partial
// decision (the other party's task was already live before it landed).
// ---------------------------------------------------------------------------

// Step 27: both PRODUCT_DESIGNER's and PMO's DECIDE_QUALITY_ORDER task just
// appeared at once.
export async function notifyQualityOrderSubmitted(
  tx: Prisma.TransactionClient,
  actor: Actor,
  qualityOrderId: string,
  qualityOrderCode: string,
  projectId: string,
) {
  const designers = await projectMemberIdsByRole(tx, projectId, "PRODUCT_DESIGNER");
  const pmo = await projectMemberIdsByRole(tx, projectId, "PMO");
  await notify(
    tx,
    [...designers, ...pmo],
    actor.id,
    "QUALITY_ORDER_SUBMITTED",
    `${qualityOrderCode} submitted for approval.`,
    `/quality-orders/${qualityOrderId}`,
  );
}

// ADR 0020 point 2b: a round closed into REWORK - one type for either
// trigger (a FAIL inspection or either party's rejection); the stored
// reworkTrigger/reworkReason on the history row is where that distinction
// lives, not the notification. The assigned Merchandiser's
// ENTER_INSPECTION_RESULT task reappearing alone isn't enough signal for
// something this disruptive.
export async function notifyQualityOrderRework(
  tx: Prisma.TransactionClient,
  actor: Actor,
  qualityOrderId: string,
  qualityOrderCode: string,
  assignedMerchandiserId: string,
) {
  await notify(
    tx,
    [assignedMerchandiserId],
    actor.id,
    "QUALITY_ORDER_REWORK",
    `${qualityOrderCode} needs rework - re-inspection required.`,
    `/quality-orders/${qualityOrderId}`,
  );
}

// Both decisions landed APPROVED - the assigned Merchandiser's
// ADD_SHIPPING_DETAILS task just appeared.
export async function notifyQualityOrderApproved(
  tx: Prisma.TransactionClient,
  actor: Actor,
  qualityOrderId: string,
  qualityOrderCode: string,
  assignedMerchandiserId: string,
) {
  await notify(
    tx,
    [assignedMerchandiserId],
    actor.id,
    "QUALITY_ORDER_APPROVED",
    `${qualityOrderCode} approved - ready to ship.`,
    `/quality-orders/${qualityOrderId}`,
  );
}

// Step 29: the same "notify ahead of the task list entry that will
// eventually pair with it" move ADR 0015 made for PROTO_WORK_COMPLETED
// before Slice C existed to receive it - Stage 7 (Sample Review, Slice D)
// is Product Designer's job and isn't modeled yet.
export async function notifyShippingCompleted(
  tx: Prisma.TransactionClient,
  actor: Actor,
  shippingId: string,
  shippingCode: string,
  projectId: string,
) {
  const designers = await projectMemberIdsByRole(tx, projectId, "PRODUCT_DESIGNER");
  await notify(
    tx,
    designers,
    actor.id,
    "SHIPPING_COMPLETED",
    `${shippingCode} shipped.`,
    `/shipping/${shippingId}`,
  );
}

// ADR 0020 point 4: a forced deactivation left an open Quality Order's/
// incomplete Shipping's `assignedMerchandiserId` pointing at an inactive
// account - unlike PROTO_WORK_REASSIGNMENT_NEEDED, nothing is reset (there's
// no "unassigned" QualityOrderStatus), but losing the one person who could
// act on it is still disruptive enough to notify on, not just leave to the
// live REASSIGN_MERCHANDISER task.
export async function notifyMerchandiserReassignmentNeeded(
  tx: Prisma.TransactionClient,
  actor: Actor,
  qualityOrderId: string,
  qualityOrderCode: string,
  projectId: string,
) {
  const pmo = await projectMemberIdsByRole(tx, projectId, "PMO");
  await notify(
    tx,
    pmo,
    actor.id,
    "MERCHANDISER_REASSIGNMENT_NEEDED",
    `${qualityOrderCode} needs a new Merchandiser - the previously assigned one was deactivated.`,
    `/quality-orders/${qualityOrderId}`,
  );
}

// ---------------------------------------------------------------------------
// ADR 0018 (D1) - delete vs. cancel/void.
// ---------------------------------------------------------------------------

// A cancelled Project stays visible, read-only, to its members (frozen, not
// hidden) - the link goes straight to it, unlike notifyMemberRemoved's "/"
// (a removed member genuinely can't see that Project any more).
export async function notifyProjectCancelled(
  tx: Prisma.TransactionClient,
  actor: Actor,
  projectId: string,
  projectCode: string,
) {
  const recipients = await allProjectMemberIds(tx, projectId);
  await notify(tx, recipients, actor.id, "PROJECT_CANCELLED", `Project ${projectCode} was cancelled.`, `/projects/${projectId}`);
}

// ADR 0018 (D1): same recipients as the cancellation it undoes.
export async function notifyProjectReopened(
  tx: Prisma.TransactionClient,
  actor: Actor,
  projectId: string,
  projectCode: string,
) {
  const recipients = await allProjectMemberIds(tx, projectId);
  await notify(tx, recipients, actor.id, "PROJECT_REOPENED", `Project ${projectCode} was reopened.`, `/projects/${projectId}`);
}

// Engineering always - their review on it just ended. Management too, but
// only if the latest version had already reached them (Engineering-
// confirmed) - otherwise they never had a stake in this one yet.
export async function notifyTechPackCancelled(
  tx: Prisma.TransactionClient,
  actor: Actor,
  techPackId: string,
  techPackCode: string,
  projectId: string,
  latestVersionConfirmed: boolean,
) {
  const engineering = await projectMemberIdsByRole(tx, projectId, "ENGINEERING");
  const management = latestVersionConfirmed ? await activeIdsByRole(tx, "MANAGEMENT") : [];
  await notify(
    tx,
    [...engineering, ...management],
    actor.id,
    "TECH_PACK_CANCELLED",
    `${techPackCode} was cancelled.`,
    `/tech-packs/${techPackId}`,
  );
}

// ---------------------------------------------------------------------------
// Read side - GET /me/notifications and friends. No visibility module
// involvement needed: a notification is already scoped to its recipient at
// creation time, there is nothing further to filter.
// ---------------------------------------------------------------------------

const DEFAULT_PAGE_SIZE = 20;

export async function listForRecipient(actor: Actor, cursor?: string, limit = DEFAULT_PAGE_SIZE) {
  let cursorRow: { createdAt: Date; id: string } | undefined;
  if (cursor) {
    const row = await notificationRepository.findByIdAndRecipient(cursor, actor.id);
    if (!row) {
      throw new NotFoundError(`Notification ${cursor} not found`);
    }
    cursorRow = { createdAt: row.createdAt, id: row.id };
  }

  const items = await notificationRepository.findByRecipient(actor.id, {
    cursor: cursorRow,
    limit: limit + 1,
  });
  const hasMore = items.length > limit;
  const page = hasMore ? items.slice(0, limit) : items;
  return { items: page, nextCursor: hasMore ? page[page.length - 1].id : null };
}

export function countUnread(actor: Actor) {
  return notificationRepository.countUnread(actor.id);
}

export async function markRead(actor: Actor, id: string) {
  const notification = await notificationRepository.findByIdAndRecipient(id, actor.id);
  if (!notification) {
    throw new NotFoundError(`Notification ${id} not found`);
  }
  if (notification.readAt) return notification;
  return notificationRepository.markRead(id);
}

export async function markAllRead(actor: Actor) {
  await notificationRepository.markAllRead(actor.id);
}
