import type { Prisma, UserRole } from "@prisma/client";
import type { Task } from "@kyvera/shared-types";
import { getDeliveryReconfirmationIntervalDays } from "../config";
import * as techPackRepository from "../repositories/techPackRepository";
import * as projectRepository from "../repositories/projectRepository";
import * as projectMemberRepository from "../repositories/projectMemberRepository";
import * as protoRequestRepository from "../repositories/protoRequestRepository";
import * as protoWorkRepository from "../repositories/protoWorkRepository";
import * as qualityOrderRepository from "../repositories/qualityOrderRepository";
import * as userRepository from "../repositories/userRepository";
import type { Actor } from "./tokenService";
import * as visibility from "./visibility";

/**
 * ADR 0014: "My tasks" - computed on every request, never stored. Every
 * query here is scoped through `visibility`'s existing exports
 * (`visibleProjectIds`/`techPackStageWhere`) exactly like any other SOP
 * read, so a task can never point at something its viewer isn't allowed to
 * open. What's layered on top here is purely "does this already-reachable
 * item need this role's action right now" - a different question from
 * visibility's "can they reach it at all".
 */

async function designerTasks(actor: Actor): Promise<Task[]> {
  const visibleIds = await visibility.visibleProjectIds(actor);
  // ADR 0018 (D1, Phase 4): excludes a CANCELLED Project's Tech Packs -
  // every task-list query does, since they're moot and the Project is
  // frozen anyway.
  const scope: Prisma.TechPackWhereInput = {
    voidedAt: null,
    project: { status: { not: "CANCELLED" } },
    ...(visibleIds !== null ? { projectId: { in: visibleIds } } : {}),
  };

  const [projectsNeedingTechPack, withoutVersions, withVersions] = await Promise.all([
    projectRepository.findManyWithoutActiveTechPack(visibleIds),
    techPackRepository.findManyWithLatestVersion({ ...scope, versions: { none: {} } }),
    techPackRepository.findManyWithLatestVersion({ ...scope, versions: { some: {} } }),
  ]);

  // B1 (bug): a Project with no active Tech Pack at all - the designer's
  // very first move (SOP Stage 2, steps 4-6), previously the one state
  // with no task for this role.
  const tasks: Task[] = projectsNeedingTechPack.map((project) => ({
    type: "CREATE_TECH_PACK",
    message: `Create a Tech Pack for ${project.code}.`,
    link: `/projects/${project.id}`,
    projectId: project.id,
    projectCode: project.code,
    occurredAt: project.createdAt.toISOString(),
    overdue: false,
  }));

  for (const tp of withoutVersions) {
    tasks.push({
      type: "UPLOAD_FIRST_VERSION",
      message: `Upload v1 for ${tp.code}.`,
      link: `/tech-packs/${tp.id}`,
      projectId: tp.projectId,
      projectCode: tp.project.code,
      techPackId: tp.id,
      techPackCode: tp.code,
      occurredAt: tp.createdAt.toISOString(),
      overdue: false,
    });
  }

  for (const tp of withVersions) {
    const latest = tp.versions[0];
    const latestRemark = latest.remarks[0];
    if (latest.confirmation === null && latestRemark && latestRemark.author.role !== "PRODUCT_DESIGNER") {
      tasks.push({
        type: "ADDRESS_REMARKS",
        message: `New remarks on ${tp.code} v${latest.versionNumber}.`,
        link: `/tech-packs/${tp.id}`,
        projectId: tp.projectId,
        projectCode: tp.project.code,
        techPackId: tp.id,
        techPackCode: tp.code,
        versionNumber: latest.versionNumber,
        occurredAt: latestRemark.createdAt.toISOString(),
        overdue: false,
      });
    }
  }

  // ADR 0020: this role's own independent copy of DECIDE_QUALITY_ORDER -
  // clears only once `productDesignerDecision` is set, regardless of PMO's.
  const submittedForDesigner = await qualityOrderRepository.findManySubmittedForDecisionTasks(visibleIds);
  for (const qo of submittedForDesigner) {
    if (qo.productDesignerDecision !== null) continue;
    tasks.push({
      type: "DECIDE_QUALITY_ORDER",
      message: `Decide ${qo.code}.`,
      link: `/quality-orders/${qo.id}`,
      projectId: qo.projectId,
      projectCode: qo.project.code,
      qualityOrderId: qo.id,
      qualityOrderCode: qo.code,
      occurredAt: qo.submittedAt!.toISOString(),
      overdue: false,
    });
  }

  return tasks;
}

async function engineeringTasks(actor: Actor): Promise<Task[]> {
  const visibleIds = await visibility.visibleProjectIds(actor);
  // ADR 0018 (D1, Phase 4): see designerTasks's own comment.
  const scope: Prisma.TechPackWhereInput = {
    voidedAt: null,
    versions: { some: {} },
    project: { status: { not: "CANCELLED" } },
    ...(visibleIds !== null ? { projectId: { in: visibleIds } } : {}),
  };

  const withVersions = await techPackRepository.findManyWithLatestVersion(scope);

  const tasks: Task[] = [];
  for (const tp of withVersions) {
    const latest = tp.versions[0];
    const latestRemark = latest.remarks[0];
    const waitingOnDesigner = latestRemark !== undefined && latestRemark.author.role === "ENGINEERING";
    if (latest.confirmation === null && !waitingOnDesigner) {
      tasks.push({
        type: "REVIEW_VERSION",
        message: `Review ${tp.code} v${latest.versionNumber}.`,
        link: `/tech-packs/${tp.id}`,
        projectId: tp.projectId,
        projectCode: tp.project.code,
        techPackId: tp.id,
        techPackCode: tp.code,
        versionNumber: latest.versionNumber,
        occurredAt: latest.uploadedAt.toISOString(),
        overdue: false,
      });
    }
  }
  return tasks;
}

async function managementTasks(): Promise<Task[]> {
  const stageWhere = visibility.techPackStageWhere("MANAGEMENT");
  if (stageWhere === null) return [];

  // ADR 0018 (D1, Phase 4): MANAGEMENT is see-all, so unlike every other
  // role's own task query here, this one has no existing project-id scope
  // to piggyback on - the exclusion has to be stated directly.
  const techPacks = await techPackRepository.findManyForDecisionTasks({
    voidedAt: null,
    project: { status: { not: "CANCELLED" } },
    ...stageWhere,
  });

  const tasks: Task[] = [];
  for (const tp of techPacks) {
    const hasPendingNewerVersion = tp.versions[0]?.confirmation === null;
    if (hasPendingNewerVersion) continue;
    const latestConfirmed = tp.versions.find((v) => v.confirmation !== null);
    if (!latestConfirmed || latestConfirmed.approval !== null) continue;
    tasks.push({
      type: "DECIDE_VERSION",
      message: `Decide ${tp.code} v${latestConfirmed.versionNumber}.`,
      link: `/tech-packs/${tp.id}`,
      projectId: tp.projectId,
      projectCode: tp.project.code,
      techPackId: tp.id,
      techPackCode: tp.code,
      versionNumber: latestConfirmed.versionNumber,
      // Non-null: `latestConfirmed` was found via `v.confirmation !== null`.
      occurredAt: latestConfirmed.confirmation!.confirmedAt.toISOString(),
      overdue: false,
    });
  }
  return tasks;
}

// ADR 0015 adds three PMO contributions on top of the existing "waiting for
// design" one: a ProtoRequest with no manufacturer yet, one that's ready to
// confirm (manufacturer + PO, not yet confirmed), and a ProtoWork still
// sitting in the Work Queue. "Add a Product Designer" is a fifth, added
// while fixing B1. ADR 0017: PMO is no longer see-all, so every one of these
// is now scoped to the Projects this PMO is actually a member of.
async function pmoTasks(actor: Actor): Promise<Task[]> {
  const visibleIds = await visibility.visibleProjectIds(actor);
  const [projectsWithoutTechPack, projectsWithoutDesigner, projectsWithoutEngineer] = await Promise.all([
    projectRepository.findManyWithoutTechPacks(visibleIds),
    projectRepository.findManyWithoutActiveDesigner(visibleIds),
    // ADR 0019 (N8).
    projectRepository.findManyWithoutActiveEngineer(visibleIds),
  ]);
  const tasks: Task[] = projectsWithoutTechPack.map((project) => ({
    type: "WAITING_FOR_DESIGN",
    message: `Waiting for design on ${project.code}.`,
    link: `/projects/${project.id}`,
    projectId: project.id,
    projectCode: project.code,
    occurredAt: project.createdAt.toISOString(),
    overdue: false,
  }));

  for (const project of projectsWithoutDesigner) {
    tasks.push({
      type: "ADD_PRODUCT_DESIGNER",
      message: `Add a Product Designer to ${project.code}.`,
      link: `/projects/${project.id}`,
      projectId: project.id,
      projectCode: project.code,
      occurredAt: project.createdAt.toISOString(),
      overdue: false,
    });
  }

  // ADR 0019 (N8, row 4): confirm has no ADMIN carve-in, unlike every other
  // "add someone" task here - PMO still needs its own visibility into this,
  // same as adminTasks below gets.
  for (const project of projectsWithoutEngineer) {
    tasks.push({
      type: "ADD_ENGINEER",
      message: `Add an Engineering member to ${project.code}.`,
      link: `/projects/${project.id}`,
      projectId: project.id,
      projectCode: project.code,
      occurredAt: project.createdAt.toISOString(),
      overdue: false,
    });
  }

  const protoRequests = await protoRequestRepository.findManyForPmoTasks(visibleIds);
  for (const pr of protoRequests) {
    if (pr.manufacturerId === null) {
      tasks.push({
        type: "ASSIGN_MANUFACTURER",
        message: `Assign a manufacturer for ${pr.code}.`,
        link: `/proto-requests/${pr.id}`,
        projectId: pr.projectId,
        projectCode: pr.project.code,
        protoRequestId: pr.id,
        protoRequestCode: pr.code,
        occurredAt: pr.createdAt.toISOString(),
        overdue: false,
      });
    } else if (pr.poAttachment !== null && pr.confirmedAt === null) {
      tasks.push({
        type: "CONFIRM_PROTO_REQUEST",
        message: `Confirm ${pr.code}.`,
        link: `/proto-requests/${pr.id}`,
        projectId: pr.projectId,
        projectCode: pr.project.code,
        protoRequestId: pr.id,
        protoRequestCode: pr.code,
        occurredAt: pr.poAttachment.uploadedAt.toISOString(),
        overdue: false,
      });
    }

    // ADR 0018 (N6, #38): the manufacturer assigned to this still-
    // unconfirmed Proto Request has since been deactivated - independent
    // of the ASSIGN_MANUFACTURER/CONFIRM_PROTO_REQUEST branches above, so
    // it can fire alongside either (e.g. a PO's already uploaded, but the
    // manufacturer it names is now inactive).
    if (pr.confirmedAt === null && pr.manufacturer && !pr.manufacturer.isActive) {
      tasks.push({
        type: "REASSIGN_MANUFACTURER",
        message: `Reassign the manufacturer for ${pr.code} - it's deactivated.`,
        link: `/proto-requests/${pr.id}`,
        projectId: pr.projectId,
        projectCode: pr.project.code,
        protoRequestId: pr.id,
        protoRequestCode: pr.code,
        // Non-null: this branch only runs once `pr.manufacturer` exists.
        occurredAt: pr.manufacturerAssignedAt!.toISOString(),
        overdue: false,
      });
    }

    // ADR 0019 (N8, row 8): awaiting a PO, and this Project has nobody who
    // can upload one - not a block (uploading a PO has a working ADMIN
    // fallback and is a one-shot administrative step, not an ongoing
    // responsibility), purely a visibility nudge, same shape as
    // ADD_PRODUCT_DESIGNER/ADD_ENGINEER.
    if (pr.manufacturerId !== null && pr.poAttachment === null) {
      const activeFinance = await projectMemberRepository.findUserIdsByProjectAndRole(pr.projectId, "FINANCE");
      if (activeFinance.length === 0) {
        tasks.push({
          type: "ADD_FINANCE_MEMBER",
          message: `Add a Finance member to ${pr.project.code} - ${pr.code} is awaiting a PO.`,
          link: `/projects/${pr.projectId}`,
          projectId: pr.projectId,
          projectCode: pr.project.code,
          protoRequestId: pr.id,
          protoRequestCode: pr.code,
          occurredAt: pr.manufacturerAssignedAt!.toISOString(),
          overdue: false,
        });
      }
    }
  }

  const queued = await protoWorkRepository.findManyQueued(visibleIds);
  for (const pw of queued) {
    tasks.push({
      type: "ASSIGN_MERCHANDISER",
      message: `Assign a merchandiser for ${pw.code}.`,
      link: `/proto-work/${pw.id}`,
      projectId: pw.projectId,
      projectCode: pw.project.code,
      protoWorkId: pw.id,
      protoWorkCode: pw.code,
      occurredAt: pw.createdAt.toISOString(),
      overdue: false,
    });
  }

  // ADR 0020: PMO's own independent copy of DECIDE_QUALITY_ORDER.
  const submittedForPmo = await qualityOrderRepository.findManySubmittedForDecisionTasks(visibleIds);
  for (const qo of submittedForPmo) {
    if (qo.pmoDecision !== null) continue;
    tasks.push({
      type: "DECIDE_QUALITY_ORDER",
      message: `Decide ${qo.code}.`,
      link: `/quality-orders/${qo.id}`,
      projectId: qo.projectId,
      projectCode: qo.project.code,
      qualityOrderId: qo.id,
      qualityOrderCode: qo.code,
      occurredAt: qo.submittedAt!.toISOString(),
      overdue: false,
    });
  }

  // ADR 0020 point 4: live-computed, same "no new state to write" shape as
  // ADD_PMO/ADD_PRODUCT_DESIGNER/ADD_ENGINEER - a forced deactivation leaves
  // QualityOrder.assignedMerchandiserId exactly as it was rather than
  // resetting it, so this is what surfaces the gap.
  const needingMerchandiserReassignment = await qualityOrderRepository.findManyNeedingMerchandiserReassignment(visibleIds);
  for (const qo of needingMerchandiserReassignment) {
    tasks.push({
      type: "REASSIGN_MERCHANDISER",
      message: `Reassign the Merchandiser for ${qo.code} - the previous one is deactivated.`,
      link: `/quality-orders/${qo.id}`,
      projectId: qo.projectId,
      projectCode: qo.project.code,
      qualityOrderId: qo.id,
      qualityOrderCode: qo.code,
      occurredAt: new Date().toISOString(),
      overdue: false,
    });
  }

  return tasks;
}

// ADR 0015: a ProtoRequest with a manufacturer assigned but no PO yet. Once
// a PO exists, the business rule in protoRequestService.confirmProtoRequest
// already guarantees `confirmedAt` can't be set without one, so no extra
// filter is needed to exclude already-confirmed Proto Requests.
async function financeTasks(actor: Actor): Promise<Task[]> {
  const visibleIds = await visibility.visibleProjectIds(actor);
  const protoRequests = await protoRequestRepository.findManyForFinanceTasks(visibleIds);
  return protoRequests.map((pr) => ({
    type: "UPLOAD_PO",
    message: `Upload the PO for ${pr.code}.`,
    link: `/proto-requests/${pr.id}`,
    projectId: pr.projectId,
    projectCode: pr.project.code,
    protoRequestId: pr.id,
    protoRequestCode: pr.code,
    // Non-null: this query already filters to `manufacturerId: { not: null }`.
    occurredAt: pr.manufacturerAssignedAt!.toISOString(),
    overdue: false,
  }));
}

// ADR 0015: a ProtoWork assigned to this actor, not completed, whose latest
// delivery confirmation (or `assignedAt` if there isn't one yet) is older
// than the reconfirmation interval - the SOP's "system should prompt for
// periodic delivery-date confirmation" (step 22).
async function merchandiserTasks(actor: Actor): Promise<Task[]> {
  const visibleIds = await visibility.visibleProjectIds(actor);
  const assigned = await protoWorkRepository.findManyAssignedTo(actor.id, visibleIds);

  const staleBefore = new Date();
  staleBefore.setDate(staleBefore.getDate() - getDeliveryReconfirmationIntervalDays());

  const tasks: Task[] = [];
  for (const pw of assigned) {
    const lastConfirmedAt = pw.deliveryConfirmations[0]?.confirmedAt ?? pw.assignedAt;
    if (lastConfirmedAt !== null && lastConfirmedAt <= staleBefore) {
      tasks.push({
        type: "RECONFIRM_DELIVERY_DATE",
        message: `Reconfirm the delivery date for ${pw.code}.`,
        link: `/proto-work/${pw.id}`,
        projectId: pw.projectId,
        projectCode: pw.project.code,
        protoWorkId: pw.id,
        protoWorkCode: pw.code,
        occurredAt: lastConfirmedAt.toISOString(),
        // U3: the only task type the SOP describes as prompted at a
        // deadline (step 22) - existing at all already means the
        // reconfirmation interval has passed.
        overdue: true,
      });
    }
  }

  // ADR 0020: the assigned Merchandiser's own progressive Stage 6 tasks -
  // exactly one of these four is ever live at once per Quality Order.
  const ownQualityOrders = await qualityOrderRepository.findManyAssignedToForTasks(actor.id, visibleIds);
  for (const qo of ownQualityOrders) {
    if (qo.status === "AWAITING_QA" && qo.qaResourceId === null) {
      tasks.push({
        type: "ASSIGN_QA_RESOURCE",
        message: `Assign a QA resource for ${qo.code}.`,
        link: `/quality-orders/${qo.id}`,
        projectId: qo.projectId,
        projectCode: qo.project.code,
        qualityOrderId: qo.id,
        qualityOrderCode: qo.code,
        occurredAt: qo.createdAt.toISOString(),
        overdue: false,
      });
    } else if (qo.status === "AWAITING_QA" || qo.status === "REWORK") {
      tasks.push({
        type: "ENTER_INSPECTION_RESULT",
        message: `Enter the inspection result for ${qo.code}.`,
        link: `/quality-orders/${qo.id}`,
        projectId: qo.projectId,
        projectCode: qo.project.code,
        qualityOrderId: qo.id,
        qualityOrderCode: qo.code,
        occurredAt: (qo.reviewHistory[0]?.reworkClosedAt ?? qo.qaResourceAssignedAt ?? qo.createdAt).toISOString(),
        overdue: false,
      });
    } else if (qo.status === "INSPECTED") {
      tasks.push({
        type: "SUBMIT_QUALITY_ORDER",
        message: `Submit ${qo.code} for approval.`,
        link: `/quality-orders/${qo.id}`,
        projectId: qo.projectId,
        projectCode: qo.project.code,
        qualityOrderId: qo.id,
        qualityOrderCode: qo.code,
        // Non-null: INSPECTED is only reached via a just-set inspectionEnteredAt.
        occurredAt: qo.inspectionEnteredAt!.toISOString(),
        overdue: false,
      });
    } else if (qo.status === "APPROVED" && qo.shipping !== null && qo.shipping.completedAt === null) {
      tasks.push({
        type: "ADD_SHIPPING_DETAILS",
        message: `Add shipping details for ${qo.code}.`,
        link: `/quality-orders/${qo.id}`,
        projectId: qo.projectId,
        projectCode: qo.project.code,
        qualityOrderId: qo.id,
        qualityOrderCode: qo.code,
        // Non-null: APPROVED is only reached once completedAt is set.
        occurredAt: qo.completedAt!.toISOString(),
        overdue: false,
      });
    }
  }

  // ADR 0020, ADR 0019 row 9: this Merchandiser's own REASSIGN_QA_RESOURCE -
  // a QA resource deactivated while its Quality Order is still unsubmitted.
  const needingQaResourceReassignment = await qualityOrderRepository.findManyNeedingQaResourceReassignment(actor.id);
  for (const qo of needingQaResourceReassignment) {
    tasks.push({
      type: "REASSIGN_QA_RESOURCE",
      message: `Reassign the QA resource for ${qo.code} - it's deactivated.`,
      link: `/quality-orders/${qo.id}`,
      projectId: qo.projectId,
      projectCode: qo.project.code,
      qualityOrderId: qo.id,
      qualityOrderCode: qo.code,
      // Non-null: this branch only runs once `qo.qaResourceId` is set.
      occurredAt: qo.qaResourceAssignedAt!.toISOString(),
      overdue: false,
    });
  }

  return tasks;
}

// ADR 0017 point 7: a safety net, not the primary mechanism - every Project
// with no active PMO member at all (a migration leftover, or a gap before
// N8's deactivate/role-change guard lands). ADMIN is see-all, so this is
// always unscoped.
async function adminTasks(): Promise<Task[]> {
  const [projectsWithoutPmo, projectsWithoutEngineer, activeManagement] = await Promise.all([
    projectRepository.findManyWithoutActivePmo(),
    // ADR 0019 (N8, row 4): ADMIN's own copy of the same list pmoTasks
    // gets - confirm has no ADMIN carve-in, so ADMIN needs direct
    // visibility too, not just a PMO's.
    projectRepository.findManyWithoutActiveEngineer(null),
    // ADR 0019 (N8, row 7): a single, un-Project-scoped task - present
    // exactly while zero active MANAGEMENT users exist at all.
    userRepository.countActiveByRole("MANAGEMENT"),
  ]);

  const tasks: Task[] = projectsWithoutPmo.map((project) => ({
    type: "ADD_PMO",
    message: `Add a PMO to ${project.code}.`,
    link: `/projects/${project.id}`,
    projectId: project.id,
    projectCode: project.code,
    occurredAt: project.createdAt.toISOString(),
    overdue: false,
  }));

  for (const project of projectsWithoutEngineer) {
    tasks.push({
      type: "ADD_ENGINEER",
      message: `Add an Engineering member to ${project.code}.`,
      link: `/projects/${project.id}`,
      projectId: project.id,
      projectCode: project.code,
      occurredAt: project.createdAt.toISOString(),
      overdue: false,
    });
  }

  if (activeManagement === 0) {
    tasks.push({
      type: "MANAGEMENT_UNAVAILABLE",
      message: "No active Management user - Tech Pack approvals are blocked.",
      link: "/users",
      // No Project to point at - see shared-types' own doc comment on
      // Task.projectId/projectCode.
      occurredAt: new Date().toISOString(),
      overdue: false,
    });
  }

  return tasks;
}

const TASK_LISTS: Partial<Record<UserRole, (actor: Actor) => Promise<Task[]>>> = {
  PRODUCT_DESIGNER: designerTasks,
  ENGINEERING: engineeringTasks,
  MANAGEMENT: managementTasks,
  PMO: pmoTasks,
  FINANCE: financeTasks,
  MERCHANDISER: merchandiserTasks,
  ADMIN: adminTasks,
};

export async function listMyTasks(actor: Actor): Promise<Task[]> {
  const list = TASK_LISTS[actor.role];
  if (!list) return [];
  return list(actor);
}
