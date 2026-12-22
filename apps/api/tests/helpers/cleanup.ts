import { prisma } from "../../src/repositories/prismaClient";
import { attachmentStorage } from "../../src/services/storage";
import { cleanupTestUsers } from "./auth";

/**
 * The FK-respecting teardown every SOP test file needs, now one level
 * deeper than before Slice B (ADR 0015): a TechPack's chain can run all the
 * way down through a confirmed ProtoRequest into a ProtoWork and its own
 * children, and a PO is an Attachment owned by the ProtoRequest rather than
 * the TechPackVersion. Centralized here (rather than copy-pasted per file,
 * the pre-Slice-B convention) because the chain got long enough that
 * duplicating it five times risked getting the order wrong in one copy.
 */
export async function cleanupSopFixtures(opts: {
  projectIds: string[];
  techPackIds: string[];
  manufacturerIds?: string[];
  qaResourceIds?: string[];
}) {
  try {
    await cleanupSopFixturesOrThrow(opts);
  } catch (err) {
    // Loud, not silent (CLAUDE.md): whichever step failed, say so and name
    // exactly what this call was trying to remove - globalSetup's teardown
    // check is the backstop that still catches the leftover rows even if
    // this message gets missed in a long log.
    throw new Error(
      `cleanupSopFixtures failed partway through - some of projects=[${opts.projectIds.join(", ")}] ` +
        `techPacks=[${opts.techPackIds.join(", ")}] manufacturers=[${(opts.manufacturerIds ?? []).join(", ")}] ` +
        `qaResources=[${(opts.qaResourceIds ?? []).join(", ")}] may be left in the database for a later test ` +
        `file to trip over. Original error: ${String(err)}`,
      { cause: err },
    );
  }
}

async function cleanupSopFixturesOrThrow(opts: {
  projectIds: string[];
  techPackIds: string[];
  manufacturerIds?: string[];
  qaResourceIds?: string[];
}) {
  const { projectIds, techPackIds, manufacturerIds = [], qaResourceIds = [] } = opts;

  const tpAttachments = await prisma.attachment.findMany({
    where: { techPackVersion: { techPackId: { in: techPackIds } } },
    select: { id: true, storageKey: true },
  });
  const poAttachments = await prisma.attachment.findMany({
    where: { protoRequest: { techPackVersion: { techPackId: { in: techPackIds } } } },
    select: { id: true, storageKey: true },
  });
  // ADR 0020: a Quality Order's inspection report file(s).
  const qoAttachments = await prisma.attachment.findMany({
    where: { qualityOrder: { protoWork: { protoRequest: { techPackVersion: { techPackId: { in: techPackIds } } } } } },
    select: { id: true, storageKey: true },
  });
  const allAttachments = [...tpAttachments, ...poAttachments, ...qoAttachments];
  await prisma.attachment.deleteMany({ where: { id: { in: allAttachments.map((a) => a.id) } } });
  await Promise.all(allAttachments.map((a) => attachmentStorage.delete(a.storageKey)));

  // ADR 0020 (Slice C): Quality Order/Shipping chain, one level deeper than
  // ProtoWork - has to go before the ProtoWork it points at (onDelete:
  // Restrict) and before the TechPack chain beneath it.
  const qoWhere = { protoWork: { protoRequest: { techPackVersion: { techPackId: { in: techPackIds } } } } };
  await prisma.shipping.deleteMany({ where: { qualityOrder: qoWhere } });
  await prisma.qualityOrderMerchandiserAssignmentHistory.deleteMany({ where: { qualityOrder: qoWhere } });
  await prisma.qualityOrderUpdate.deleteMany({ where: { qualityOrder: qoWhere } });
  await prisma.qualityOrderReviewHistory.deleteMany({ where: { qualityOrder: qoWhere } });
  await prisma.qualityOrder.deleteMany({ where: qoWhere });

  await prisma.protoWorkUpdate.deleteMany({
    where: { protoWork: { protoRequest: { techPackVersion: { techPackId: { in: techPackIds } } } } },
  });
  await prisma.protoWorkDeliveryConfirmation.deleteMany({
    where: { protoWork: { protoRequest: { techPackVersion: { techPackId: { in: techPackIds } } } } },
  });
  // ADR 0019 (N8): written on every real assignment too, not just a forced
  // deactivation's reset - has to go before the ProtoWork it points at.
  await prisma.protoWorkAssignmentHistory.deleteMany({
    where: { protoWork: { protoRequest: { techPackVersion: { techPackId: { in: techPackIds } } } } },
  });
  await prisma.protoWork.deleteMany({
    where: { protoRequest: { techPackVersion: { techPackId: { in: techPackIds } } } },
  });
  await prisma.protoRequest.deleteMany({
    where: { techPackVersion: { techPackId: { in: techPackIds } } },
  });
  await prisma.techPackRemark.deleteMany({ where: { techPackVersion: { techPackId: { in: techPackIds } } } });
  await prisma.techPackConfirmation.deleteMany({
    where: { techPackVersion: { techPackId: { in: techPackIds } } },
  });
  await prisma.techPackApproval.deleteMany({
    where: { techPackVersion: { techPackId: { in: techPackIds } } },
  });
  await prisma.techPackVersion.deleteMany({ where: { techPackId: { in: techPackIds } } });
  // Successors (supersedesId set) first - two separate statements so a
  // superseded TechPack and its successor in the same `in` list don't race
  // their own self-referencing FK.
  await prisma.techPack.deleteMany({ where: { id: { in: techPackIds }, supersedesId: { not: null } } });
  await prisma.techPack.deleteMany({ where: { id: { in: techPackIds } } });

  // ADR 0018 (D1): Project's own append-only status log (cancel/reopen).
  await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: projectIds } } });
  await prisma.projectMemberHistory.deleteMany({ where: { projectId: { in: projectIds } } });
  await prisma.projectMember.deleteMany({ where: { projectId: { in: projectIds } } });
  await prisma.project.deleteMany({ where: { id: { in: projectIds } } });

  // After every ProtoRequest that referenced one is gone (above).
  await prisma.manufacturerMaster.deleteMany({ where: { id: { in: manufacturerIds } } });
  // After every QualityOrder that referenced one is gone (above).
  await prisma.qaResourceMaster.deleteMany({ where: { id: { in: qaResourceIds } } });

  await cleanupTestUsers();
  await prisma.$disconnect();
}
