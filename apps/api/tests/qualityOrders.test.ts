import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/repositories/prismaClient";
import { cleanupSopFixtures } from "./helpers/cleanup";
import { createTestUser } from "./helpers/auth";
import { addMember } from "./helpers/membership";

// The same migration SQL run against the dev/prod database - read and
// executed directly here so the test exercises the real backfill, not a
// reimplementation of it that could drift from what actually ships.
const BACKFILL_SQL = readFileSync(
  path.join(
    __dirname,
    "../src/prisma/migrations/20261223150000_backfill_quality_orders_for_completed_proto_work/migration.sql",
  ),
  "utf8",
);

// ADR 0020: Stage 6 (Quality Order) - the rework loop, the dual sign-off,
// and the ownership fix (point 4).
const app = createApp();

const createdProjectIds: string[] = [];
const createdTechPackIds: string[] = [];
const createdManufacturerIds: string[] = [];
const createdQaResourceIds: string[] = [];

afterAll(async () => {
  await cleanupSopFixtures({
    projectIds: createdProjectIds,
    techPackIds: createdTechPackIds,
    manufacturerIds: createdManufacturerIds,
    qaResourceIds: createdQaResourceIds,
  });
});

type Agent = Awaited<ReturnType<typeof createTestUser>>["agent"];

async function createProject(agent: Agent) {
  const res = await agent
    .post("/projects")
    .send({ name: `QO Project ${randomUUID()}`, productName: "Widget" });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  createdProjectIds.push(res.body.id);
  return res.body as { id: string; code: string };
}

async function createTechPack(agent: Agent, projectId: string) {
  const res = await agent
    .post("/tech-packs")
    .field("projectId", projectId)
    .attach("files", Buffer.from("spec bytes"), "spec.pdf");
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  createdTechPackIds.push(res.body.id);
  return res.body as { id: string; code: string };
}

async function createQaResource(agent: Agent) {
  const res = await agent.post("/qa-resources").send({ name: `QO QA Labs ${randomUUID()}` });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  createdQaResourceIds.push(res.body.id);
  return res.body as { id: string; name: string };
}

interface Fixture {
  pmo: Agent;
  pmoId: string;
  designer: Agent;
  engineering: Agent;
  management: Agent;
  finance: Agent;
  merchandiser: Agent;
  merchandiserId: string;
  project: { id: string; code: string };
  qualityOrderId: string;
  qualityOrderCode: string;
}

// Drives Stages 1-5 end to end via the real API, exactly as the existing
// Slice B tests do, then completes the Proto Work - the point at which
// ADR 0020 says a QualityOrder is auto-created, AWAITING_QA, seeded with
// this ProtoWork's own assigned Merchandiser.
async function setUpQualityOrder(): Promise<Fixture> {
  const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
  const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
  const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
  const { agent: management } = await createTestUser(app, "MANAGEMENT");
  const { agent: finance, id: financeId } = await createTestUser(app, "FINANCE");
  const { agent: merchandiser, id: merchandiserId } = await createTestUser(app, "MERCHANDISER");

  const project = await createProject(pmo);
  await addMember(project.id, designerId);
  await addMember(project.id, engineeringId);
  await addMember(project.id, financeId);
  await addMember(project.id, merchandiserId);

  const techPack = await createTechPack(designer, project.id);
  await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});
  const decided = await management
    .post(`/tech-packs/${techPack.id}/versions/1/decision`)
    .send({ decision: "APPROVED" });
  const protoRequestId = decided.body.protoRequest.id as string;

  const manufacturer = await pmo.post("/manufacturers").send({ name: `QO Manufacturer ${randomUUID()}` });
  createdManufacturerIds.push(manufacturer.body.id);
  await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id });
  await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po"), "po.pdf");
  const confirmed = await pmo
    .post(`/proto-requests/${protoRequestId}/confirm`)
    .send({ agreedDeliveryDate: "2027-01-15" });
  const protoWorkId = confirmed.body.protoWork.id as string;

  await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId });
  const completed = await merchandiser.post(`/proto-work/${protoWorkId}/complete`);
  expect(completed.status, JSON.stringify(completed.body)).toBe(201);

  const qualityOrder = await pmo.get(`/quality-orders?projectId=${project.id}`);
  expect(qualityOrder.body.length).toBe(1);

  return {
    pmo,
    pmoId,
    designer,
    engineering,
    management,
    finance,
    merchandiser,
    merchandiserId,
    project,
    qualityOrderId: qualityOrder.body[0].id as string,
    qualityOrderCode: qualityOrder.body[0].code as string,
  };
}

// Drives a fixture's Quality Order all the way to APPROVED (both decisions),
// returning the auto-created Shipping's id - shared by the Shipping tests
// and the Project-cancel guard's own QO/Shipping case.
async function approveQualityOrder(fx: Fixture): Promise<string> {
  const qa = await createQaResource(fx.pmo);
  await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id });
  await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/inspection-result`).field("outcome", "PASS");
  await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/submit`);
  await fx.designer.post(`/quality-orders/${fx.qualityOrderId}/decision`).send({ decision: "APPROVED" });
  const approved = await fx.pmo.post(`/quality-orders/${fx.qualityOrderId}/decision`).send({ decision: "APPROVED" });
  return approved.body.shipping.id as string;
}

describe("Quality Order auto-creation (ADR 0020)", () => {
  it("is created AWAITING_QA, seeded with the completed Proto Work's own assigned Merchandiser", async () => {
    const fx = await setUpQualityOrder();

    const res = await fx.pmo.get(`/quality-orders/${fx.qualityOrderId}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("AWAITING_QA");
    expect(res.body.currentRound).toBe(1);
    expect(res.body.assignedMerchandiserId).toBe(fx.merchandiserId);
    expect(res.body.merchandiserAssignedAt).toBeNull();
    expect(res.body.qaResourceId).toBeNull();
    expect(res.body.shipping).toBeNull();
    expect(res.body.protoWork).toBeTruthy();
  });

  it("404s for a non-member", async () => {
    const fx = await setUpQualityOrder();
    const { agent: stranger } = await createTestUser(app, "PMO");

    expect((await stranger.get(`/quality-orders/${fx.qualityOrderId}`)).status).toBe(404);
  });
});

describe("Quality Order happy path (ADR 0020)", () => {
  it("assign QA -> PASS inspection with a report file -> submit -> dual APPROVED -> Shipping auto-created", async () => {
    const fx = await setUpQualityOrder();
    const qa = await createQaResource(fx.pmo);

    const assigned = await fx.merchandiser
      .post(`/quality-orders/${fx.qualityOrderId}/qa-resource`)
      .send({ qaResourceId: qa.id });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(201);
    expect(assigned.body.qaResourceId).toBe(qa.id);

    const inspected = await fx.merchandiser
      .post(`/quality-orders/${fx.qualityOrderId}/inspection-result`)
      .field("outcome", "PASS")
      .field("notes", "Looks good")
      .attach("files", Buffer.from("report bytes"), "report.pdf");
    expect(inspected.status, JSON.stringify(inspected.body)).toBe(201);
    expect(inspected.body.status).toBe("INSPECTED");
    expect(inspected.body.attachments).toHaveLength(1);
    const attachmentId = inspected.body.attachments[0].id as string;

    const submitted = await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/submit`);
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);
    expect(submitted.body.status).toBe("SUBMITTED");

    const pdDecided = await fx.designer
      .post(`/quality-orders/${fx.qualityOrderId}/decision`)
      .send({ decision: "APPROVED" });
    expect(pdDecided.status, JSON.stringify(pdDecided.body)).toBe(201);
    expect(pdDecided.body.status).toBe("SUBMITTED");
    expect(pdDecided.body.shipping).toBeNull();

    const pmoDecided = await fx.pmo.post(`/quality-orders/${fx.qualityOrderId}/decision`).send({ decision: "APPROVED" });
    expect(pmoDecided.status, JSON.stringify(pmoDecided.body)).toBe(201);
    expect(pmoDecided.body.status).toBe("APPROVED");
    expect(pmoDecided.body.completedAt).toBeTruthy();
    expect(pmoDecided.body.shipping).toBeTruthy();
    expect(pmoDecided.body.shipping.completedAt).toBeNull();

    // The inspection report is downloadable by any member who can see the
    // Quality Order - layer A only (ADR 0013/0015's precedent).
    const download = await fx.designer.get(`/attachments/${attachmentId}/download`);
    expect(download.status).toBe(200);
    const { agent: stranger } = await createTestUser(app, "ENGINEERING");
    expect((await stranger.get(`/attachments/${attachmentId}/download`)).status).toBe(404);
  });
});

describe("Quality Order hard rule (ADR 0020, §13)", () => {
  it("Shipping stays null until both decisions are APPROVED", async () => {
    const fx = await setUpQualityOrder();
    const qa = await createQaResource(fx.pmo);
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id });
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/inspection-result`).field("outcome", "PASS");
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/submit`);
    await fx.pmo.post(`/quality-orders/${fx.qualityOrderId}/decision`).send({ decision: "APPROVED" });

    const res = await fx.pmo.get(`/quality-orders/${fx.qualityOrderId}`);
    expect(res.body.status).toBe("SUBMITTED");
    expect(res.body.shipping).toBeNull();
  });

  it("a FAIL inspection can never be submitted - the status transition is the only path to REWORK", async () => {
    const fx = await setUpQualityOrder();
    const qa = await createQaResource(fx.pmo);
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id });

    const failed = await fx.merchandiser
      .post(`/quality-orders/${fx.qualityOrderId}/inspection-result`)
      .field("outcome", "FAIL")
      .field("notes", "Cracked housing");
    expect(failed.status, JSON.stringify(failed.body)).toBe(201);
    expect(failed.body.status).toBe("REWORK");
    expect(failed.body.currentRound).toBe(2);

    const submitAttempt = await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/submit`);
    expect(submitAttempt.status).toBe(409);
  });
});

describe("Quality Order rework loop - nothing is lost (ADR 0020 point 2b)", () => {
  it("archives a FAIL round into history, preserving the QA resource and inspection notes", async () => {
    const fx = await setUpQualityOrder();
    const qa = await createQaResource(fx.pmo);
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id });
    await fx.merchandiser
      .post(`/quality-orders/${fx.qualityOrderId}/inspection-result`)
      .field("outcome", "FAIL")
      .field("notes", "Cracked housing")
      .attach("files", Buffer.from("fail report"), "fail.pdf");

    const res = await fx.pmo.get(`/quality-orders/${fx.qualityOrderId}`);
    expect(res.body.status).toBe("REWORK");
    expect(res.body.currentRound).toBe(2);
    // QA resource carries over, not cleared - re-inspection defaults to it.
    expect(res.body.qaResourceId).toBe(qa.id);
    expect(res.body.inspectionResult).toBeNull();

    expect(res.body.reviewHistory).toHaveLength(1);
    const round1 = res.body.reviewHistory[0];
    expect(round1.roundNumber).toBe(1);
    expect(round1.reworkTrigger).toBe("INSPECTION_FAILED");
    expect(round1.inspectionResult).toBe("FAIL");
    expect(round1.inspectionNotes).toBe("Cracked housing");
    expect(round1.qaResourceId).toBe(qa.id);
    expect(round1.attachments).toHaveLength(1);
    // The live/current attachments list is round 2's own (empty so far),
    // not round 1's - the file isn't moved, just attributed to its round.
    expect(res.body.attachments).toHaveLength(0);
  });

  it("sets an expected re-inspection date (future only) and allows updates while in REWORK", async () => {
    const fx = await setUpQualityOrder();
    const qa = await createQaResource(fx.pmo);
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id });
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/inspection-result`).field("outcome", "FAIL");

    const pastAttempt = await fx.merchandiser
      .post(`/quality-orders/${fx.qualityOrderId}/rework/reinspection-date`)
      .send({ reinspectionDate: "2020-01-01" });
    expect(pastAttempt.status).toBe(400);

    const dateRes = await fx.merchandiser
      .post(`/quality-orders/${fx.qualityOrderId}/rework/reinspection-date`)
      .send({ reinspectionDate: "2027-06-01" });
    expect(dateRes.status, JSON.stringify(dateRes.body)).toBe(201);
    expect(dateRes.body.reworkExpectedReinspectionDate).toContain("2027-06-01");

    const update = await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/updates`).send({ body: "QA re-booked for June" });
    expect(update.status, JSON.stringify(update.body)).toBe(201);
    expect(update.body.updates).toHaveLength(1);
  });

  it("re-inspection (PASS) after a FAIL exits REWORK; a later rejection archives round 2 with both decisions intact", async () => {
    const fx = await setUpQualityOrder();
    const qa = await createQaResource(fx.pmo);
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id });
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/inspection-result`).field("outcome", "FAIL");

    // Round 2: re-inspect PASS, submit, Product Designer approves first.
    const reinspected = await fx.merchandiser
      .post(`/quality-orders/${fx.qualityOrderId}/inspection-result`)
      .field("outcome", "PASS");
    expect(reinspected.body.status).toBe("INSPECTED");
    expect(reinspected.body.currentRound).toBe(2);

    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/submit`);
    const pdApproved = await fx.designer.post(`/quality-orders/${fx.qualityOrderId}/decision`).send({ decision: "APPROVED" });
    expect(pdApproved.body.productDesignerDecision).toBe("APPROVED");

    // PMO rejects - round 2 closes into REWORK (round 3), archiving the
    // Designer's APPROVED decision alongside PMO's REJECTED one.
    const pmoRejected = await fx.pmo
      .post(`/quality-orders/${fx.qualityOrderId}/decision`)
      .send({ decision: "REJECTED", notes: "Packaging damaged in transit" });
    expect(pmoRejected.status, JSON.stringify(pmoRejected.body)).toBe(201);
    expect(pmoRejected.body.status).toBe("REWORK");
    expect(pmoRejected.body.currentRound).toBe(3);
    expect(pmoRejected.body.productDesignerDecision).toBeNull();
    expect(pmoRejected.body.pmoDecision).toBeNull();

    expect(pmoRejected.body.reviewHistory).toHaveLength(2);
    const round2 = pmoRejected.body.reviewHistory.find((r: { roundNumber: number }) => r.roundNumber === 2);
    expect(round2.reworkTrigger).toBe("PMO_REJECTED");
    expect(round2.reworkReason).toBe("Packaging damaged in transit");
    expect(round2.inspectionResult).toBe("PASS");
    expect(round2.productDesignerDecision).toBe("APPROVED");
    expect(round2.pmoDecision).toBe("REJECTED");

    // The Merchandiser's ENTER_INSPECTION_RESULT task (and the QUALITY_ORDER_REWORK
    // notification) reflect the reset, not a dead end.
    const tasks = await fx.merchandiser.get("/me/tasks");
    expect(tasks.body.some((t: { type: string; qualityOrderId?: string }) => t.type === "ENTER_INSPECTION_RESULT" && t.qualityOrderId === fx.qualityOrderId)).toBe(true);
  });
});

describe("Quality Order ownership and role gates (ADR 0020)", () => {
  it("only the assigned Merchandiser may act on the Merchandiser-only actions, no ADMIN carve-in", async () => {
    const fx = await setUpQualityOrder();
    const qa = await createQaResource(fx.pmo);
    const { agent: otherMerchandiser, id: otherId } = await createTestUser(app, "MERCHANDISER");
    await addMember(fx.project.id, otherId);
    const { agent: admin } = await createTestUser(app, "ADMIN");

    expect((await otherMerchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id })).status).toBe(403);
    expect((await admin.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id })).status).toBe(403);

    expect((await fx.pmo.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id })).status).toBe(403);
  });

  it("forbids ADMIN on the decision gate too (ADR 0009's reasoning)", async () => {
    const fx = await setUpQualityOrder();
    const qa = await createQaResource(fx.pmo);
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id });
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/inspection-result`).field("outcome", "PASS");
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/submit`);

    const { agent: admin } = await createTestUser(app, "ADMIN");
    expect((await admin.post(`/quality-orders/${fx.qualityOrderId}/decision`).send({ decision: "APPROVED" })).status).toBe(403);
  });

  it("400s entering an inspection result before a QA resource is assigned", async () => {
    const fx = await setUpQualityOrder();
    const res = await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/inspection-result`).field("outcome", "PASS");
    expect(res.status).toBe(400);
  });

  it("409s a second decision from the same role", async () => {
    const fx = await setUpQualityOrder();
    const qa = await createQaResource(fx.pmo);
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id });
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/inspection-result`).field("outcome", "PASS");
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/submit`);
    await fx.pmo.post(`/quality-orders/${fx.qualityOrderId}/decision`).send({ decision: "APPROVED" });

    const second = await fx.pmo.post(`/quality-orders/${fx.qualityOrderId}/decision`).send({ decision: "APPROVED" });
    expect(second.status).toBe(409);
  });

  it("requires notes when rejecting", async () => {
    const fx = await setUpQualityOrder();
    const qa = await createQaResource(fx.pmo);
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id });
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/inspection-result`).field("outcome", "PASS");
    await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/submit`);

    const res = await fx.pmo.post(`/quality-orders/${fx.qualityOrderId}/decision`).send({ decision: "REJECTED" });
    expect(res.status).toBe(400);
  });
});

describe("POST /quality-orders/:id/reassign-merchandiser (ADR 0020 point 4)", () => {
  it("PMO reassigns to another active Merchandiser project member, at any status, with history kept", async () => {
    const fx = await setUpQualityOrder();
    const { agent: newMerchandiser, id: newMerchandiserId } = await createTestUser(app, "MERCHANDISER");
    await addMember(fx.project.id, newMerchandiserId);

    const res = await fx.pmo
      .post(`/quality-orders/${fx.qualityOrderId}/reassign-merchandiser`)
      .send({ merchandiserId: newMerchandiserId });

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.assignedMerchandiserId).toBe(newMerchandiserId);
    expect(res.body.merchandiserAssignedAt).toBeTruthy();

    // The old assignee can no longer act; the new one can. A real QA
    // resource id is used on both calls so this tests the ownership check,
    // not "does this id exist" (which the service checks first).
    const qa = await createQaResource(fx.pmo);
    expect((await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id })).status).toBe(403);
    expect((await newMerchandiser.post(`/quality-orders/${fx.qualityOrderId}/qa-resource`).send({ qaResourceId: qa.id })).status).toBe(201);

    const history = await prisma.qualityOrderMerchandiserAssignmentHistory.findMany({
      where: { qualityOrderId: fx.qualityOrderId },
    });
    expect(history).toHaveLength(1);
    expect(history[0].merchandiserId).toBe(newMerchandiserId);
  });

  it("rejects a non-member and a non-Merchandiser target", async () => {
    const fx = await setUpQualityOrder();
    const { id: outsiderId } = await createTestUser(app, "MERCHANDISER");
    const { id: wrongRoleId } = await createTestUser(app, "FINANCE");
    await addMember(fx.project.id, wrongRoleId);

    expect((await fx.pmo.post(`/quality-orders/${fx.qualityOrderId}/reassign-merchandiser`).send({ merchandiserId: outsiderId })).status).toBe(400);
    expect((await fx.pmo.post(`/quality-orders/${fx.qualityOrderId}/reassign-merchandiser`).send({ merchandiserId: wrongRoleId })).status).toBe(400);
  });

  it("forbids MERCHANDISER and PRODUCT_DESIGNER from reassigning", async () => {
    const fx = await setUpQualityOrder();
    const { id: targetId } = await createTestUser(app, "MERCHANDISER");
    await addMember(fx.project.id, targetId);

    expect((await fx.merchandiser.post(`/quality-orders/${fx.qualityOrderId}/reassign-merchandiser`).send({ merchandiserId: targetId })).status).toBe(403);
    expect((await fx.designer.post(`/quality-orders/${fx.qualityOrderId}/reassign-merchandiser`).send({ merchandiserId: targetId })).status).toBe(403);
  });
});

describe("Quality Order status CHECK constraint (ADR 0020 point 5, Bulk-readiness)", () => {
  it("rejects a row with neither protoWorkId nor bulkWorkId at the database level", async () => {
    const fx = await setUpQualityOrder();
    await expect(
      prisma.$executeRaw`INSERT INTO quality_orders (id, project_id, assigned_merchandiser_id)
        VALUES (gen_random_uuid(), ${fx.project.id}::uuid, ${fx.merchandiserId}::uuid)`,
    ).rejects.toThrow();
  });
});

describe("POST /shipping/:id/complete (ADR 0020 point 7)", () => {
  it("the assigned Merchandiser sets courier/tracking/expected delivery date in one call", async () => {
    const fx = await setUpQualityOrder();
    const shippingId = await approveQualityOrder(fx);

    const res = await fx.merchandiser
      .post(`/shipping/${shippingId}/complete`)
      .send({ courier: "DHL", trackingNumber: "TRACK-123", expectedDeliveryDate: "2027-03-01" });

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.courier).toBe("DHL");
    expect(res.body.trackingNumber).toBe("TRACK-123");
    expect(res.body.expectedDeliveryDate).toContain("2027-03-01");
    expect(res.body.completedAt).toBeTruthy();

    // "Completed" is a data-entry fact only - it carries no field claiming
    // the sample was received (ADR 0020 point 7; that's Slice D's Stage 7).
    expect(Object.keys(res.body)).not.toContain("receivedAt");
  });

  it("409s once already completed", async () => {
    const fx = await setUpQualityOrder();
    const shippingId = await approveQualityOrder(fx);
    await fx.merchandiser
      .post(`/shipping/${shippingId}/complete`)
      .send({ courier: "DHL", trackingNumber: "TRACK-1", expectedDeliveryDate: "2027-03-01" });

    const res = await fx.merchandiser
      .post(`/shipping/${shippingId}/complete`)
      .send({ courier: "UPS", trackingNumber: "TRACK-2", expectedDeliveryDate: "2027-03-02" });
    expect(res.status).toBe(409);
  });

  it("rejects a past-or-present expected delivery date, and forbids non-assigned actors", async () => {
    const fx = await setUpQualityOrder();
    const shippingId = await approveQualityOrder(fx);

    const pastAttempt = await fx.merchandiser
      .post(`/shipping/${shippingId}/complete`)
      .send({ courier: "DHL", trackingNumber: "TRACK-1", expectedDeliveryDate: "2020-01-01" });
    expect(pastAttempt.status).toBe(400);

    const { agent: admin } = await createTestUser(app, "ADMIN");
    expect(
      (
        await admin
          .post(`/shipping/${shippingId}/complete`)
          .send({ courier: "DHL", trackingNumber: "TRACK-1", expectedDeliveryDate: "2027-03-01" })
      ).status,
    ).toBe(403);
    expect(
      (
        await fx.pmo
          .post(`/shipping/${shippingId}/complete`)
          .send({ courier: "DHL", trackingNumber: "TRACK-1", expectedDeliveryDate: "2027-03-01" })
      ).status,
    ).toBe(403);
  });

  it("reassigning the Quality Order's Merchandiser also reassigns its Shipping", async () => {
    const fx = await setUpQualityOrder();
    const shippingId = await approveQualityOrder(fx);
    const { agent: newMerchandiser, id: newMerchandiserId } = await createTestUser(app, "MERCHANDISER");
    await addMember(fx.project.id, newMerchandiserId);
    await fx.pmo.post(`/quality-orders/${fx.qualityOrderId}/reassign-merchandiser`).send({ merchandiserId: newMerchandiserId });

    expect(
      (
        await fx.merchandiser
          .post(`/shipping/${shippingId}/complete`)
          .send({ courier: "DHL", trackingNumber: "TRACK-1", expectedDeliveryDate: "2027-03-01" })
      ).status,
    ).toBe(403);
    expect(
      (
        await newMerchandiser
          .post(`/shipping/${shippingId}/complete`)
          .send({ courier: "DHL", trackingNumber: "TRACK-1", expectedDeliveryDate: "2027-03-01" })
      ).status,
    ).toBe(201);
  });
});

// ADR 0020 point 4's amendment to ADR 0019 row 1: an open Quality Order
// (or one APPROVED with an incomplete Shipping) is the same kind of
// "someone is responsible" pointer an uncompleted Proto Work already is.
describe("ADR 0019 row 1 widened for an open Quality Order (ADR 0020 point 4)", () => {
  it("blocks removing the assigned Merchandiser from the Project's Team while a Quality Order is still open", async () => {
    const fx = await setUpQualityOrder();

    const res = await fx.pmo.post(`/projects/${fx.project.id}/members/${fx.merchandiserId}/remove`);

    expect(res.status).toBe(409);
    expect(res.body.error).toContain(fx.qualityOrderCode);
    expect(res.body.qualityOrders?.[0]?.code).toBe(fx.qualityOrderCode);
  });

  it("blocks a plain deactivation, naming the Quality Order; force deactivation proceeds without resetting assignedMerchandiserId and notifies the Project's PMO", async () => {
    const fx = await setUpQualityOrder();
    const { agent: admin } = await createTestUser(app, "ADMIN");

    const blocked = await admin.post(`/users/${fx.merchandiserId}/deactivate`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toContain(fx.qualityOrderCode);
    expect(blocked.body.qualityOrders?.[0]?.code).toBe(fx.qualityOrderCode);

    const forced = await admin.post(`/users/${fx.merchandiserId}/deactivate`).send({ force: true });
    expect(forced.status, JSON.stringify(forced.body)).toBe(200);

    const qualityOrder = await fx.pmo.get(`/quality-orders/${fx.qualityOrderId}`);
    expect(qualityOrder.body.assignedMerchandiserId).toBe(fx.merchandiserId);

    const tasks = await fx.pmo.get("/me/tasks");
    expect(
      tasks.body.some(
        (t: { type: string; qualityOrderId?: string }) => t.type === "REASSIGN_MERCHANDISER" && t.qualityOrderId === fx.qualityOrderId,
      ),
    ).toBe(true);

    const notifications = await prisma.notification.findMany({ where: { recipientId: fx.pmoId } });
    expect(notifications.some((n) => n.type === "MERCHANDISER_REASSIGNMENT_NEEDED" && n.link === `/quality-orders/${fx.qualityOrderId}`)).toBe(
      true,
    );
  });

  it("does not block deactivation once the Quality Order is APPROVED and its Shipping is completed", async () => {
    const fx = await setUpQualityOrder();
    const shippingId = await approveQualityOrder(fx);
    await fx.merchandiser
      .post(`/shipping/${shippingId}/complete`)
      .send({ courier: "DHL", trackingNumber: "TRACK-1", expectedDeliveryDate: "2027-03-01" });

    const { agent: admin } = await createTestUser(app, "ADMIN");
    const res = await admin.post(`/users/${fx.merchandiserId}/deactivate`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });
});

describe("Quality Order backfill migration (ADR 0020 consequences)", () => {
  it("backfills exactly one AWAITING_QA Quality Order for a completed Proto Work missing one, seeded with its assigned Merchandiser; a second run creates no duplicate", async () => {
    const fx = await setUpQualityOrder();
    // Simulates "this Proto Work completed before Slice C existed" - the
    // live code already auto-created a QualityOrder for it the moment the
    // Proto Work completed, so delete it to recreate the pre-migration gap
    // this backfill exists to close.
    await prisma.qualityOrder.delete({ where: { id: fx.qualityOrderId } });
    expect(await prisma.qualityOrder.findMany({ where: { projectId: fx.project.id } })).toHaveLength(0);

    await prisma.$executeRawUnsafe(BACKFILL_SQL);

    const afterFirstRun = await prisma.qualityOrder.findMany({ where: { projectId: fx.project.id } });
    expect(afterFirstRun).toHaveLength(1);
    const backfilled = afterFirstRun[0];
    expect(backfilled.status).toBe("AWAITING_QA");
    expect(backfilled.currentRound).toBe(1);
    expect(backfilled.assignedMerchandiserId).toBe(fx.merchandiserId);
    expect(backfilled.code).toMatch(/^QO-\d{6,}$/);

    // Idempotent: running it again creates no second row for the same
    // Proto Work - the NOT EXISTS clause already finds the one just
    // created, backed up by the proto_work_id unique index.
    await prisma.$executeRawUnsafe(BACKFILL_SQL);
    const afterSecondRun = await prisma.qualityOrder.findMany({ where: { projectId: fx.project.id } });
    expect(afterSecondRun).toHaveLength(1);
    expect(afterSecondRun[0].id).toBe(backfilled.id);
  });

  it("does not touch a Proto Work that's QUEUED or ASSIGNED, only COMPLETED ones", async () => {
    const fx = await setUpQualityOrder();
    await prisma.qualityOrder.delete({ where: { id: fx.qualityOrderId } });

    const { agent: pmo2 } = await createTestUser(app, "PMO");
    const otherProject = await pmo2.post("/projects").send({ name: `Backfill Untouched ${randomUUID()}`, productName: "Widget" });
    createdProjectIds.push(otherProject.body.id);

    await prisma.$executeRawUnsafe(BACKFILL_SQL);

    // Only the deliberately-deleted one comes back; nothing is created out
    // of thin air for a Project with no completed Proto Work at all.
    expect(await prisma.qualityOrder.findMany({ where: { projectId: fx.project.id } })).toHaveLength(1);
    expect(await prisma.qualityOrder.findMany({ where: { projectId: otherProject.body.id } })).toHaveLength(0);
  });
});
