import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { UserRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/repositories/prismaClient";
import { attachmentStorage } from "../src/services/storage";
import { cleanupSopFixtures } from "./helpers/cleanup";
import { createTestUser } from "./helpers/auth";
import { addMember } from "./helpers/membership";

// ADR 0018 (D1): delete vs. cancel/void - Project/TechPack cancel, every
// hard-delete path, remark soft-delete, and the User hard-delete relation
// audit (N4).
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

async function createProject(agent: Agent, body: Record<string, unknown> = {}) {
  const res = await agent
    .post("/projects")
    .send({ name: `D1 Host Project ${randomUUID()}`, productName: "Widget", ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  createdProjectIds.push(res.body.id);
  return res.body as { id: string; code: string; status: string };
}

async function createTechPack(agent: Agent, projectId: string) {
  const res = await agent
    .post("/tech-packs")
    .field("projectId", projectId)
    .attach("files", Buffer.from("spec bytes"), "spec.pdf");
  if (res.status === 201) createdTechPackIds.push(res.body.id);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; code: string };
}

function uploadAnotherVersion(agent: Agent, techPackId: string) {
  return agent.post(`/tech-packs/${techPackId}/versions`).attach("files", Buffer.from("v2 bytes"), "v2.pdf");
}

function notificationsFor(recipientId: string) {
  return prisma.notification.findMany({ where: { recipientId }, orderBy: { createdAt: "asc" } });
}

// ---------------------------------------------------------------------------
// Project cancel / delete
// ---------------------------------------------------------------------------

describe("POST /projects/:id/cancel (ADR 0018, D1)", () => {
  it("PMO member cancels an ACTIVE Project with a reason", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);

    const res = await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "Product scrapped" });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("CANCELLED");
    expect(res.body.cancelReason).toBe("Product scrapped");
    expect(res.body.cancelledAt).not.toBeNull();
    // Caught by a screenshot check, not this test originally: the response
    // used to be missing `cancelledBy` entirely (not just a null id) -
    // `cancelledById` alone, being a plain scalar, stayed green the whole
    // time.
    expect(res.body.cancelledById).toBe(pmoId);
    expect(res.body.cancelledBy?.name).toBe("Test pmo");
  });

  it("ADMIN may cancel too", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const project = await createProject(pmo);

    const res = await admin.post(`/projects/${project.id}/cancel`).send({ reason: "Abandoned" });
    expect(res.status).toBe(200);
  });

  it("requires a non-empty reason", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);

    expect((await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "   " })).status).toBe(400);
    expect((await pmo.post(`/projects/${project.id}/cancel`).send({})).status).toBe(400);
  });

  it("409s if already cancelled", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "First" });

    const res = await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "Second" });
    expect(res.status).toBe(409);
  });

  it("blocks cancellation while an unconfirmed Proto Request, uncompleted Proto Work, or (ADR 0020) open Quality Order exists, naming them", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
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

    const blockedUnconfirmed = await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "Try now" });
    expect(blockedUnconfirmed.status).toBe(409);
    expect(blockedUnconfirmed.body.error).toContain(decided.body.protoRequest.code);

    const manufacturer = await pmo.post("/manufacturers").send({ name: `Acme ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);
    await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id });
    await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po"), "po.pdf");
    const confirmed = await pmo
      .post(`/proto-requests/${protoRequestId}/confirm`)
      .send({ agreedDeliveryDate: "2027-01-15" });
    const protoWorkId = confirmed.body.protoWork.id as string;

    const blockedUncompleted = await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "Try again" });
    expect(blockedUncompleted.status).toBe(409);
    expect(blockedUncompleted.body.error).toContain(confirmed.body.protoWork.code);

    await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId });
    const completed = await merchandiser.post(`/proto-work/${protoWorkId}/complete`);
    const qualityOrderList = await pmo.get(`/quality-orders?projectId=${project.id}`);
    const qualityOrderId = qualityOrderList.body[0].id as string;
    const qualityOrderCode = qualityOrderList.body[0].code as string;
    expect(completed.status, JSON.stringify(completed.body)).toBe(201);

    // ADR 0020 amendment to ADR 0018's cancel rule: completing the Proto
    // Work no longer clears this guard on its own - the auto-created
    // Quality Order is itself an open external commitment now.
    const blockedOpenQo = await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "Try yet again" });
    expect(blockedOpenQo.status).toBe(409);
    expect(blockedOpenQo.body.error).toContain(qualityOrderCode);

    const qa = await pmo.post("/qa-resources").send({ name: `D1 QA ${randomUUID()}` });
    createdQaResourceIds.push(qa.body.id);
    await merchandiser.post(`/quality-orders/${qualityOrderId}/qa-resource`).send({ qaResourceId: qa.body.id });
    await merchandiser.post(`/quality-orders/${qualityOrderId}/inspection-result`).field("outcome", "PASS");
    await merchandiser.post(`/quality-orders/${qualityOrderId}/submit`);
    await designer.post(`/quality-orders/${qualityOrderId}/decision`).send({ decision: "APPROVED" });
    const approved = await pmo.post(`/quality-orders/${qualityOrderId}/decision`).send({ decision: "APPROVED" });
    const shippingId = approved.body.shipping.id as string;

    // APPROVED, but its Shipping isn't completed yet - still open.
    const blockedIncompleteShipping = await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "Still not yet" });
    expect(blockedIncompleteShipping.status).toBe(409);
    expect(blockedIncompleteShipping.body.error).toContain(qualityOrderCode);

    await merchandiser
      .post(`/shipping/${shippingId}/complete`)
      .send({ courier: "DHL", trackingNumber: "TRACK-1", expectedDeliveryDate: "2027-02-01" });

    const res = await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "Now it works" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it("notifies every current member except the actor", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);

    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "Scrapped" });

    const designerNotes = await notificationsFor(designerId);
    expect(designerNotes.some((n) => n.type === "PROJECT_CANCELLED")).toBe(true);
    const pmoNotes = await notificationsFor(pmoId);
    expect(pmoNotes.some((n) => n.type === "PROJECT_CANCELLED")).toBe(false);
  });

  it.each(["FINANCE", "PRODUCT_DESIGNER", "ENGINEERING", "MANAGEMENT", "MERCHANDISER"] as UserRole[])(
    "forbids %s",
    async (role) => {
      const { agent: pmo } = await createTestUser(app, "PMO");
      const { agent } = await createTestUser(app, role);
      const project = await createProject(pmo);

      expect((await agent.post(`/projects/${project.id}/cancel`).send({ reason: "x" })).status).toBe(403);
    },
  );

  it("freezes every further Project-scoped write (Tech Pack creation, membership)", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { id: outsiderId } = await createTestUser(app, "FINANCE");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "Frozen" });

    const createRes = await designer
      .post("/tech-packs")
      .field("projectId", project.id)
      .attach("files", Buffer.from("x"), "x.pdf");
    expect(createRes.status).toBe(409);

    const addRes = await pmo.post(`/projects/${project.id}/members`).send({ userId: outsiderId });
    expect(addRes.status).toBe(409);
  });

  it("reflects canDelete on GET /projects and GET /projects/:id", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);

    const beforeTechPack = await pmo.get(`/projects/${project.id}`);
    expect(beforeTechPack.body.canDelete).toBe(true);

    await createTechPack(designer, project.id);

    const afterTechPack = await pmo.get(`/projects/${project.id}`);
    expect(afterTechPack.body.canDelete).toBe(false);

    const list = await pmo.get("/projects");
    const entry = list.body.find((p: { id: string }) => p.id === project.id);
    expect(entry.canDelete).toBe(false);
  });
});

describe("DELETE /projects/:id (ADR 0018, D1)", () => {
  it("hard-deletes a Project with zero Tech Packs", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);

    const res = await pmo.delete(`/projects/${project.id}`);
    expect(res.status).toBe(204);
    expect(await prisma.project.findUnique({ where: { id: project.id } })).toBeNull();
    createdProjectIds.splice(createdProjectIds.indexOf(project.id), 1);
  });

  it("409s once a Tech Pack exists", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await createTechPack(designer, project.id);

    const res = await pmo.delete(`/projects/${project.id}`);
    expect(res.status).toBe(409);
  });

  it("404s an unknown Project", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    expect((await pmo.delete(`/projects/${randomUUID()}`)).status).toBe(404);
  });

  // Found by actually running the Cancel -> Reopen -> Delete flow end to
  // end (a screenshot check, not a scratch script): `removeWithMembership`
  // didn't clear `ProjectStatusHistory` rows, so a Project that had ever
  // been cancelled and reopened could never be deleted even with zero
  // TechPacks - the FK backstop caught it, but for the wrong reason
  // (ProjectStatusHistory is bookkeeping, not real history).
  it("hard-deletes a Project that was previously cancelled and reopened", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const project = await createProject(pmo);
    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "x" });
    await admin.post(`/projects/${project.id}/reopen`).send({ reason: "y" });

    const res = await pmo.delete(`/projects/${project.id}`);

    expect(res.status).toBe(204);
    expect(await prisma.project.findUnique({ where: { id: project.id } })).toBeNull();
    expect(await prisma.projectStatusHistory.findMany({ where: { projectId: project.id } })).toHaveLength(0);
    createdProjectIds.splice(createdProjectIds.indexOf(project.id), 1);
  });
});

describe("POST /projects/:id/reopen (ADR 0018, D1)", () => {
  it("ADMIN reopens a cancelled Project with a reason - status ACTIVE, cancel fields cleared", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const project = await createProject(pmo);
    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "Scrapped" });

    const res = await admin.post(`/projects/${project.id}/reopen`).send({ reason: "Revived after all" });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ACTIVE");
    expect(res.body.cancelReason).toBeNull();
    expect(res.body.cancelledById).toBeNull();
    expect(res.body.cancelledAt).toBeNull();
  });

  it("keeps the cancellation on record in ProjectStatusHistory even after reopening", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const project = await createProject(pmo);
    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "First reason" });
    await admin.post(`/projects/${project.id}/reopen`).send({ reason: "Second reason" });

    const history = await prisma.projectStatusHistory.findMany({
      where: { projectId: project.id },
      orderBy: { at: "asc" },
    });
    expect(history.map((h) => ({ action: h.action, reason: h.reason }))).toEqual([
      { action: "CANCELLED", reason: "First reason" },
      { action: "REOPENED", reason: "Second reason" },
    ]);
  });

  it("requires a non-empty reason", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const project = await createProject(pmo);
    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "x" });

    expect((await admin.post(`/projects/${project.id}/reopen`).send({ reason: "  " })).status).toBe(400);
  });

  it("409s a Project that isn't cancelled", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const project = await createProject(pmo);

    expect((await admin.post(`/projects/${project.id}/reopen`).send({ reason: "x" })).status).toBe(409);
  });

  it.each(["PMO", "FINANCE", "PRODUCT_DESIGNER", "ENGINEERING", "MANAGEMENT", "MERCHANDISER"] as UserRole[])(
    "forbids %s - narrower than cancel's own PMO-or-ADMIN gate",
    async (role) => {
      const { agent: pmo } = await createTestUser(app, "PMO");
      const { agent } = await createTestUser(app, role);
      const project = await createProject(pmo);
      await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "x" });

      expect((await agent.post(`/projects/${project.id}/reopen`).send({ reason: "x" })).status).toBe(403);
    },
  );

  it("notifies every current member except the actor", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "x" });

    await admin.post(`/projects/${project.id}/reopen`).send({ reason: "Revived" });

    expect((await notificationsFor(pmoId)).some((n) => n.type === "PROJECT_REOPENED")).toBe(true);
    expect((await notificationsFor(designerId)).some((n) => n.type === "PROJECT_REOPENED")).toBe(true);
  });

  it("unfreezes the Project - writes work again once reopened", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "x" });
    await admin.post(`/projects/${project.id}/reopen`).send({ reason: "y" });

    const res = await designer
      .post("/tech-packs")
      .field("projectId", project.id)
      .attach("files", Buffer.from("spec"), "spec.pdf");
    expect(res.status).toBe(201);
    createdTechPackIds.push(res.body.id);
  });
});

// ---------------------------------------------------------------------------
// TechPack cancel / delete / version delete / remark soft-delete
// ---------------------------------------------------------------------------

describe("POST /tech-packs/:id/cancel (ADR 0018, D1)", () => {
  async function setUpUnconfirmedTechPack() {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management, id: managementId } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const techPack = await createTechPack(designer, project.id);
    return { pmo, designer, designerId, engineering, engineeringId, management, managementId, project, techPack };
  }

  it("PRODUCT_DESIGNER member cancels with a reason, no successor, voidedVia CANCELLED", async () => {
    const { designer, techPack } = await setUpUnconfirmedTechPack();

    const res = await designer.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "Redirecting the design" });

    expect(res.status).toBe(200);
    expect(res.body.voidedAt).not.toBeNull();
    expect(res.body.voidedVia).toBe("CANCELLED");
    expect(res.body.voidReason).toBe("Redirecting the design");
    expect(res.body.supersededBy).toBeNull();
  });

  it("ADMIN may cancel too", async () => {
    const { techPack } = await setUpUnconfirmedTechPack();
    const { agent: admin } = await createTestUser(app, "ADMIN");

    expect((await admin.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "x" })).status).toBe(200);
  });

  it("requires a non-empty reason", async () => {
    const { designer, techPack } = await setUpUnconfirmedTechPack();
    expect((await designer.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "" })).status).toBe(400);
  });

  it("409s once already voided", async () => {
    const { designer, techPack } = await setUpUnconfirmedTechPack();
    await designer.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "First" });

    expect((await designer.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "Second" })).status).toBe(409);
  });

  it("409s once a version is approved (Management has already decided)", async () => {
    const { designer, engineering, management, techPack } = await setUpUnconfirmedTechPack();
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});
    await management.post(`/tech-packs/${techPack.id}/versions/1/decision`).send({ decision: "APPROVED" });

    const res = await designer.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "Too late" });
    expect(res.status).toBe(409);
  });

  it.each(["ENGINEERING", "MANAGEMENT", "FINANCE", "MERCHANDISER"] as UserRole[])("forbids %s", async (role) => {
    const { techPack } = await setUpUnconfirmedTechPack();
    const { agent } = await createTestUser(app, role);
    expect((await agent.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "x" })).status).toBe(403);
  });

  it("notifies ENGINEERING members always; MANAGEMENT only once the latest version is confirmed", async () => {
    const { designer, engineeringId, techPack } = await setUpUnconfirmedTechPack();
    const { id: management2Id } = await createTestUser(app, "MANAGEMENT");

    await designer.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "Not yet confirmed" });

    expect((await notificationsFor(engineeringId)).some((n) => n.type === "TECH_PACK_CANCELLED")).toBe(true);
    expect((await notificationsFor(management2Id)).some((n) => n.type === "TECH_PACK_CANCELLED")).toBe(false);
  });

  it("notifies MANAGEMENT too once the latest version was Engineering-confirmed", async () => {
    const { designer, engineering, techPack } = await setUpUnconfirmedTechPack();
    const { id: management2Id } = await createTestUser(app, "MANAGEMENT");
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});

    await designer.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "Confirmed but redirecting" });

    expect((await notificationsFor(management2Id)).some((n) => n.type === "TECH_PACK_CANCELLED")).toBe(true);
  });

  it("the designer's CREATE_TECH_PACK task reappears once the Project's only active Tech Pack is cancelled", async () => {
    const { designer, project, techPack } = await setUpUnconfirmedTechPack();

    const before = await designer.get("/me/tasks");
    expect(before.body.some((t: { type: string }) => t.type === "CREATE_TECH_PACK")).toBe(false);

    await designer.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "Starting over" });

    const after = await designer.get("/me/tasks");
    expect(
      after.body.some((t: { type: string; projectId: string }) => t.type === "CREATE_TECH_PACK" && t.projectId === project.id),
    ).toBe(true);
  });

  it("distinguishes a rejection's voidedVia from a cancel's", async () => {
    const { designer, engineering, management, techPack: rejectedOne } = await setUpUnconfirmedTechPack();
    await engineering.post(`/tech-packs/${rejectedOne.id}/versions/1/confirm`).send({});
    await management.post(`/tech-packs/${rejectedOne.id}/versions/1/decision`).send({ decision: "REJECTED", notes: "bad BOM" });

    const rejected = await designer.get(`/tech-packs/${rejectedOne.id}`);
    expect(rejected.body.voidedVia).toBe("REJECTED");
    expect(rejected.body.supersededBy).not.toBeNull();

    const { designer: designer2, techPack: cancelledOne } = await setUpUnconfirmedTechPack();
    await designer2.post(`/tech-packs/${cancelledOne.id}/cancel`).send({ reason: "abandoned" });
    const cancelled = await designer2.get(`/tech-packs/${cancelledOne.id}`);
    expect(cancelled.body.voidedVia).toBe("CANCELLED");
    expect(cancelled.body.supersededBy).toBeNull();

    // The successor created by the rejection has its own id - track it for cleanup.
    createdTechPackIds.push(rejected.body.supersededBy.id);
  });
});

describe("DELETE /tech-packs/:id (ADR 0018, D1)", () => {
  it("hard-deletes a TechPack with zero versions", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const techPack = await createTechPack(designer, project.id);
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});
    const decided = await management
      .post(`/tech-packs/${techPack.id}/versions/1/decision`)
      .send({ decision: "REJECTED", notes: "bad" });
    const successorId = decided.body.techPack.id as string;

    const res = await designer.delete(`/tech-packs/${successorId}`);
    expect(res.status).toBe(204);
    expect(await prisma.techPack.findUnique({ where: { id: successorId } })).toBeNull();
  });

  it("409s once a version exists", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    const techPack = await createTechPack(designer, project.id);

    expect((await designer.delete(`/tech-packs/${techPack.id}`)).status).toBe(409);
  });
});

describe("DELETE /tech-packs/:id/versions/:versionNumber (ADR 0018, D1)", () => {
  it("hard-deletes the latest clean version and removes the stored file", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    const techPack = await createTechPack(designer, project.id);
    const v2 = await uploadAnotherVersion(designer, techPack.id);
    const storageKey = v2.body.versions[0].attachments[0].storageKey as string;

    const res = await designer.delete(`/tech-packs/${techPack.id}/versions/2`);
    expect(res.status).toBe(204);
    expect(await prisma.techPackVersion.findUnique({ where: { techPackId_versionNumber: { techPackId: techPack.id, versionNumber: 2 } } })).toBeNull();
    await expect(attachmentStorage.read(storageKey)).rejects.toThrow();
  });

  it("logs an orphaned file and still succeeds when storage deletion fails", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    const techPack = await createTechPack(designer, project.id);
    await uploadAnotherVersion(designer, techPack.id);

    const deleteSpy = vi.spyOn(attachmentStorage, "delete").mockRejectedValueOnce(new Error("disk full"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await designer.delete(`/tech-packs/${techPack.id}/versions/2`);

    expect(res.status).toBe(204);
    expect(await prisma.techPackVersion.findUnique({ where: { techPackId_versionNumber: { techPackId: techPack.id, versionNumber: 2 } } })).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("orphaned attachment file"), expect.any(Error));

    deleteSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("409s a version that isn't the latest", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    const techPack = await createTechPack(designer, project.id);
    await uploadAnotherVersion(designer, techPack.id);

    expect((await designer.delete(`/tech-packs/${techPack.id}/versions/1`)).status).toBe(409);
  });

  it("409s a version that already has a remark", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const techPack = await createTechPack(designer, project.id);
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/remarks`).send({ body: "needs work" });

    expect((await designer.delete(`/tech-packs/${techPack.id}/versions/1`)).status).toBe(409);
  });
});

describe("DELETE /tech-packs/:id/versions/:versionNumber/remarks/:remarkId (ADR 0018, D1)", () => {
  async function setUpRemark() {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const techPack = await createTechPack(designer, project.id);
    const remark = await engineering.post(`/tech-packs/${techPack.id}/versions/1/remarks`).send({ body: "fix the BOM" });
    return { pmo, designer, engineering, engineeringId, project, techPack, remarkId: remark.body.id as string };
  }

  it("the author deletes within the window - body cleared, deletedBy/deletedAt set", async () => {
    const { engineering, engineeringId, techPack, remarkId } = await setUpRemark();

    const res = await engineering.delete(`/tech-packs/${techPack.id}/versions/1/remarks/${remarkId}`);

    expect(res.status).toBe(200);
    expect(res.body.body).toBe("");
    expect(res.body.deletedAt).not.toBeNull();
    expect(res.body.deletedById).toBe(engineeringId);
  });

  // ADR 0018 (D1): GET /tech-packs/:id is what the web app's "Remark
  // deleted by X on Y" placeholder actually reads - the populated
  // `deletedBy` relation, not just the scalar `deletedById`, must survive
  // there too. Found the same way as the missing `cancelledBy` on Project:
  // looking at the rendered page, which read "Remark deleted by on Y" with
  // the name silently missing.
  it("GET /tech-packs/:id reflects the populated deletedBy relation, not just its id", async () => {
    const { engineering, engineeringId, techPack, remarkId } = await setUpRemark();
    await engineering.delete(`/tech-packs/${techPack.id}/versions/1/remarks/${remarkId}`);

    const res = await engineering.get(`/tech-packs/${techPack.id}`);
    const remark = res.body.versions[0].remarks.find((r: { id: string }) => r.id === remarkId);
    expect(remark.deletedById).toBe(engineeringId);
    expect(remark.deletedBy?.name).toBe("Test engineering");
  });

  it("forbids a non-author, including ADMIN", async () => {
    const { designer, techPack, remarkId } = await setUpRemark();
    const { agent: admin } = await createTestUser(app, "ADMIN");

    expect((await designer.delete(`/tech-packs/${techPack.id}/versions/1/remarks/${remarkId}`)).status).toBe(403);
    expect((await admin.delete(`/tech-packs/${techPack.id}/versions/1/remarks/${remarkId}`)).status).toBe(403);
  });

  it("409s outside the 15-minute window, even for the author", async () => {
    const { engineering, techPack, remarkId } = await setUpRemark();
    await prisma.techPackRemark.update({
      where: { id: remarkId },
      data: { createdAt: new Date(Date.now() - 16 * 60 * 1000) },
    });

    const res = await engineering.delete(`/tech-packs/${techPack.id}/versions/1/remarks/${remarkId}`);
    expect(res.status).toBe(409);
  });

  it("409s once a later remark exists", async () => {
    const { designer, engineering, techPack, remarkId } = await setUpRemark();
    await designer.post(`/tech-packs/${techPack.id}/versions/1/remarks`).send({ body: "replying" });

    expect((await engineering.delete(`/tech-packs/${techPack.id}/versions/1/remarks/${remarkId}`)).status).toBe(409);
  });

  it("409s once the version has been confirmed", async () => {
    const { engineering, techPack, remarkId } = await setUpRemark();
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});

    expect((await engineering.delete(`/tech-packs/${techPack.id}/versions/1/remarks/${remarkId}`)).status).toBe(409);
  });

  it("409s once a newer version has been uploaded", async () => {
    const { designer, engineering, techPack, remarkId } = await setUpRemark();
    await uploadAnotherVersion(designer, techPack.id);

    expect((await engineering.delete(`/tech-packs/${techPack.id}/versions/1/remarks/${remarkId}`)).status).toBe(409);
  });

  // ADR 0018 (D1): GET /tech-packs/:id is what the web app actually reads
  // for the per-remark Delete button - a remark's `canDelete` must be
  // populated there too, not only on the dedicated (unused by the web app)
  // GET .../remarks list endpoint. Found by actually looking at the
  // rendered page: the button never appeared at all, for anyone, regardless
  // of timing - `getTechPack` was shaping `versions[].canDelete` but never
  // touched `versions[].remarks[].canDelete`.
  it("GET /tech-packs/:id reflects the author's own canDelete on each remark, false for everyone else", async () => {
    const { engineering, engineeringId, designer, techPack, remarkId } = await setUpRemark();

    const asAuthor = await engineering.get(`/tech-packs/${techPack.id}`);
    const remarkAsAuthor = asAuthor.body.versions[0].remarks.find((r: { id: string }) => r.id === remarkId);
    expect(remarkAsAuthor.canDelete).toBe(true);
    expect(remarkAsAuthor.authorId).toBe(engineeringId);

    const asNonAuthor = await designer.get(`/tech-packs/${techPack.id}`);
    const remarkAsNonAuthor = asNonAuthor.body.versions[0].remarks.find((r: { id: string }) => r.id === remarkId);
    expect(remarkAsNonAuthor.canDelete).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// User hard delete (N4) - every history-bearing relation on `User`, grouped
// where the domain itself couples two or more relations to the same actor
// (documented at each group).
// ---------------------------------------------------------------------------

describe("DELETE /users/:id (ADR 0018, N4)", () => {
  // ADR 0020 (Slice C) widened `userRepository.hasHistory`'s `_count` select
  // by 18 relations - each of this test's many `expectBlocked` calls hits
  // `GET /users`, which runs `hasHistory` for every user created so far, so
  // the combined cost now runs past vitest's 5000ms default, and varies
  // with how loaded the shared Postgres container is when this file's turn
  // comes up in the full suite (observed 5-20s standalone, needed more
  // under full-suite contention). A longer per-test timeout, not a
  // narrower check, is the right fix here - this test's whole point is
  // exercising every relation on `User`.
  it("blocks deletion for a user with history, across every relation on User", async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");

    async function expectBlocked(userId: string, label: string) {
      const list = await admin.get("/users");
      const entry = list.body.find((u: { id: string }) => u.id === userId);
      expect(entry.canDelete, `${label}: canDelete should be false`).toBe(false);
      const res = await admin.delete(`/users/${userId}`);
      expect(res.status, `${label}: DELETE should 409`).toBe(409);
    }

    // projectsCreated
    const { agent: pmoCreator, id: pmoCreatorId } = await createTestUser(app, "PMO");
    const project = await createProject(pmoCreator);
    await expectBlocked(pmoCreatorId, "projectsCreated");

    // projectsCancelled + projectStatusChanges (the same actor triggers
    // both - cancelProject writes a ProjectStatusHistory row for itself too)
    const { agent: adminCanceller, id: adminCancellerId } = await createTestUser(app, "ADMIN");
    const projectToCancel = await createProject(pmoCreator);
    await adminCanceller.post(`/projects/${projectToCancel.id}/cancel`).send({ reason: "x" });
    await expectBlocked(adminCancellerId, "projectsCancelled + projectStatusChanges");

    // projectStatusChanges again, via reopen (a different actor - proves
    // the relation alone blocks deletion even without also being
    // projectsCancelled)
    const { agent: adminReopener, id: adminReopenerId } = await createTestUser(app, "ADMIN");
    await adminReopener.post(`/projects/${projectToCancel.id}/reopen`).send({ reason: "y" });
    await expectBlocked(adminReopenerId, "projectStatusChanges (via reopen)");

    // techPacksCreated, techPackVersionsUploaded + attachmentsUploaded
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management, id: managementId } = await createTestUser(app, "MANAGEMENT");
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const techPack = await createTechPack(designer, project.id);
    await expectBlocked(designerId, "techPacksCreated + techPackVersionsUploaded + attachmentsUploaded");

    // techPacksVoided (voider != creator: ADMIN cancels a different designer's
    // TechPack - a fresh Project, since `project` already has an active,
    // non-voided TechPack occupying its one PROTO-phase slot).
    const { agent: designer2, id: designer2Id } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: adminVoider, id: adminVoiderId } = await createTestUser(app, "ADMIN");
    const project2 = await createProject(pmoCreator);
    await addMember(project2.id, designer2Id);
    const techPack2 = await createTechPack(designer2, project2.id);
    const voided = await adminVoider.post(`/tech-packs/${techPack2.id}/cancel`).send({ reason: "x" });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    await expectBlocked(adminVoiderId, "techPacksVoided");

    // techPackRemarks, standalone (never deleted)
    const { agent: remarkAuthor, id: remarkAuthorId } = await createTestUser(app, "ENGINEERING");
    await addMember(project.id, remarkAuthorId);
    await remarkAuthor.post(`/tech-packs/${techPack.id}/versions/1/remarks`).send({ body: "x" });
    await expectBlocked(remarkAuthorId, "techPackRemarks");

    // techPackRemarksDeleted (+ techPackRemarks for the same user) - only
    // the author may ever delete a remark, no ADMIN exemption (ADR 0009's
    // reasoning extended), so these two relations can't be isolated to
    // different users via the real API either.
    const { agent: selfDeleter, id: selfDeleterId } = await createTestUser(app, "ENGINEERING");
    await addMember(project.id, selfDeleterId);
    const ownRemark = await selfDeleter.post(`/tech-packs/${techPack.id}/versions/1/remarks`).send({ body: "y" });
    const deleted = await selfDeleter.delete(`/tech-packs/${techPack.id}/versions/1/remarks/${ownRemark.body.id}`);
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    await expectBlocked(selfDeleterId, "techPackRemarks + techPackRemarksDeleted");

    // techPackConfirmations
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});
    await expectBlocked(engineeringId, "techPackConfirmations");

    // techPackApprovals
    const decided = await management
      .post(`/tech-packs/${techPack.id}/versions/1/decision`)
      .send({ decision: "APPROVED" });
    await expectBlocked(managementId, "techPackApprovals");
    const protoRequestId = decided.body.protoRequest.id as string;

    // projectMembersAdded + projectMemberHistoryBy (the adder) and
    // projectMemberships + projectMemberHistoryFor (the added member)
    const { agent: adminAdder, id: adminAdderId } = await createTestUser(app, "ADMIN");
    const { id: addedMemberId } = await createTestUser(app, "FINANCE");
    await adminAdder.post(`/projects/${project.id}/members`).send({ userId: addedMemberId });
    await expectBlocked(adminAdderId, "projectMembersAdded + projectMemberHistoryBy");
    await expectBlocked(addedMemberId, "projectMemberships + projectMemberHistoryFor");

    // manufacturersCreated
    const { agent: pmoManufacturer, id: pmoManufacturerId } = await createTestUser(app, "PMO");
    const manufacturer = await pmoManufacturer.post("/manufacturers").send({ name: `D1 Manufacturer ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);
    await expectBlocked(pmoManufacturerId, "manufacturersCreated");

    // manufacturerAssignments
    const { agent: pmoAssigner, id: pmoAssignerId } = await createTestUser(app, "PMO");
    await addMember(project.id, pmoAssignerId);
    await pmoAssigner
      .post(`/proto-requests/${protoRequestId}/manufacturer`)
      .send({ manufacturerId: manufacturer.body.id });
    await expectBlocked(pmoAssignerId, "manufacturerAssignments");

    // protoRequestConfirmations
    const { agent: finance, id: financeId } = await createTestUser(app, "FINANCE");
    await addMember(project.id, financeId);
    await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po"), "po.pdf");
    const { agent: pmoConfirmer, id: pmoConfirmerId } = await createTestUser(app, "PMO");
    await addMember(project.id, pmoConfirmerId);
    const confirmed = await pmoConfirmer
      .post(`/proto-requests/${protoRequestId}/confirm`)
      .send({ agreedDeliveryDate: "2027-01-15" });
    await expectBlocked(pmoConfirmerId, "protoRequestConfirmations");
    const protoWorkId = confirmed.body.protoWork.id as string;

    // protoWorkAssignedBy
    const { agent: pmoAssignsMerchandiser, id: pmoAssignsMerchandiserId } = await createTestUser(app, "PMO");
    await addMember(project.id, pmoAssignsMerchandiserId);
    const { agent: merchandiser, id: merchandiserId } = await createTestUser(app, "MERCHANDISER");
    await addMember(project.id, merchandiserId);
    await pmoAssignsMerchandiser.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId });
    await expectBlocked(pmoAssignsMerchandiserId, "protoWorkAssignedBy");

    // protoWorkAssignedTo + protoWorkDeliveryConfirmed + protoWorkCompletions
    // (all three are the same person - only the assigned Merchandiser may
    // reconfirm/complete, ADR 0015 point 7/10, so these can't be isolated
    // to different users via the real API).
    await merchandiser.post(`/proto-work/${protoWorkId}/delivery-confirmations`).send({ deliveryDate: "2027-02-01" });
    await merchandiser.post(`/proto-work/${protoWorkId}/complete`);
    await expectBlocked(merchandiserId, "protoWorkAssignedTo + protoWorkDeliveryConfirmed + protoWorkCompletions");

    // protoWorkUpdatesAuthored (not ownership-restricted - any PMO/ENGINEERING/the assignee)
    const { agent: pmoUpdater, id: pmoUpdaterId } = await createTestUser(app, "PMO");
    await addMember(project.id, pmoUpdaterId);
    await pmoUpdater.post(`/proto-work/${protoWorkId}/updates`).send({ body: "done" });
    await expectBlocked(pmoUpdaterId, "protoWorkUpdatesAuthored");
  }, 45000);

  it("hard-deletes a user with zero history", async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: freshId } = await createTestUser(app, "FINANCE");

    const list = await admin.get("/users");
    expect(list.body.find((u: { id: string }) => u.id === freshId).canDelete).toBe(true);

    const res = await admin.delete(`/users/${freshId}`);
    expect(res.status).toBe(204);
    expect(await prisma.user.findUnique({ where: { id: freshId } })).toBeNull();
  });

  it("forbids deleting your own account", async () => {
    const { agent: admin, id: adminId } = await createTestUser(app, "ADMIN");
    expect((await admin.delete(`/users/${adminId}`)).status).toBe(403);
  });

  it("404s an unknown user", async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");
    expect((await admin.delete(`/users/${randomUUID()}`)).status).toBe(404);
  });
});

describe("POST /users/:id/deactivate (ADR 0018, N4) - the unfinished-ProtoWork pre-check", () => {
  async function setUpAssignedProtoWork() {
    const { agent: pmo } = await createTestUser(app, "PMO");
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

    const manufacturer = await pmo.post("/manufacturers").send({ name: `D1 N4 Co ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);
    await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id });
    await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po"), "po.pdf");
    const confirmed = await pmo
      .post(`/proto-requests/${protoRequestId}/confirm`)
      .send({ agreedDeliveryDate: "2027-01-15" });
    const protoWorkId = confirmed.body.protoWork.id as string;
    const assigned = await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId });
    return { pmo, merchandiser, merchandiserId, protoWorkId, protoWorkCode: assigned.body.code as string };
  }

  it("409s, naming the Proto Work, while the target is still the assigned Merchandiser on uncompleted work", async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { merchandiserId, protoWorkCode } = await setUpAssignedProtoWork();

    const res = await admin.post(`/users/${merchandiserId}/deactivate`);

    expect(res.status).toBe(409);
    expect(res.body.error).toContain(protoWorkCode);
  });

  it("still blocks deactivation once the Proto Work is completed, by its auto-created Quality Order (ADR 0020); force proceeds", async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { merchandiser, merchandiserId, protoWorkId } = await setUpAssignedProtoWork();
    await merchandiser.post(`/proto-work/${protoWorkId}/complete`);

    // ADR 0020 point 4's amendment: completing the Proto Work is no longer
    // enough on its own - it auto-created a Quality Order, itself now an
    // open "someone is responsible" pointer, same severity class.
    const blocked = await admin.post(`/users/${merchandiserId}/deactivate`);
    expect(blocked.status).toBe(409);

    const forced = await admin.post(`/users/${merchandiserId}/deactivate`).send({ force: true });
    expect(forced.status, JSON.stringify(forced.body)).toBe(200);
  });
});

describe("DELETE /manufacturers/:id (ADR 0018, N6)", () => {
  it("hard-deletes a manufacturer never used on a Proto Request", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const created = await pmo.post("/manufacturers").send({ name: `D1 N6 Unused ${randomUUID()}` });

    const res = await pmo.delete(`/manufacturers/${created.body.id}`);

    expect(res.status).toBe(204);
    expect(await prisma.manufacturerMaster.findUnique({ where: { id: created.body.id } })).toBeNull();
  });

  it("409s once used on a Proto Request - deactivate instead", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const techPack = await createTechPack(designer, project.id);
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});
    const decided = await management
      .post(`/tech-packs/${techPack.id}/versions/1/decision`)
      .send({ decision: "APPROVED" });
    const protoRequestId = decided.body.protoRequest.id as string;

    const manufacturer = await pmo.post("/manufacturers").send({ name: `D1 N6 Used ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);
    await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id });

    const res = await pmo.delete(`/manufacturers/${manufacturer.body.id}`);
    expect(res.status).toBe(409);
  });

  it("404s an unknown manufacturer", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    expect((await pmo.delete(`/manufacturers/${randomUUID()}`)).status).toBe(404);
  });
});

describe("REASSIGN_MANUFACTURER task (ADR 0018, N6)", () => {
  it("fires for PMO once the assigned manufacturer is deactivated on an unconfirmed Proto Request", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const techPack = await createTechPack(designer, project.id);
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});
    const decided = await management
      .post(`/tech-packs/${techPack.id}/versions/1/decision`)
      .send({ decision: "APPROVED" });
    const protoRequestId = decided.body.protoRequest.id as string;
    const protoRequestCode = decided.body.protoRequest.code as string;

    const manufacturer = await pmo.post("/manufacturers").send({ name: `D1 N6 Task ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);
    await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id });

    const before = await pmo.get("/me/tasks");
    expect(before.body.some((t: { type: string }) => t.type === "REASSIGN_MANUFACTURER")).toBe(false);

    await pmo.post(`/manufacturers/${manufacturer.body.id}/deactivate`);

    const after = await pmo.get("/me/tasks");
    const task = after.body.find((t: { type: string; protoRequestCode?: string }) => t.type === "REASSIGN_MANUFACTURER");
    expect(task).toBeTruthy();
    expect(task.protoRequestCode).toBe(protoRequestCode);
  });

  it("does not fire once the Proto Request is confirmed, even if the manufacturer is later deactivated", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const { agent: finance, id: financeId } = await createTestUser(app, "FINANCE");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    await addMember(project.id, financeId);
    const techPack = await createTechPack(designer, project.id);
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});
    const decided = await management
      .post(`/tech-packs/${techPack.id}/versions/1/decision`)
      .send({ decision: "APPROVED" });
    const protoRequestId = decided.body.protoRequest.id as string;

    const manufacturer = await pmo.post("/manufacturers").send({ name: `D1 N6 Confirmed ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);
    await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id });
    await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po"), "po.pdf");
    await pmo.post(`/proto-requests/${protoRequestId}/confirm`).send({ agreedDeliveryDate: "2027-01-15" });

    await pmo.post(`/manufacturers/${manufacturer.body.id}/deactivate`);

    const after = await pmo.get("/me/tasks");
    expect(after.body.some((t: { type: string }) => t.type === "REASSIGN_MANUFACTURER")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Phase 4: assertProjectActive freezes Stage 4/5 writes too.
//
// Cancelling a Project is itself blocked while any unconfirmed ProtoRequest
// or uncompleted ProtoWork exists (the cancel guard tested above), so none
// of these seven checks can ever actually fire through the real API - by
// the time any of them would run, the Project can't be CANCELLED. Each test
// below forces the state directly in the DB (bypassing the cancel endpoint
// entirely) specifically to prove the defense-in-depth check still catches
// it, the same way a "should never happen" guard is normally proven.
// ---------------------------------------------------------------------------

async function forceCancelled(projectId: string, byId: string) {
  await prisma.project.update({
    where: { id: projectId },
    data: { status: "CANCELLED", cancelReason: "forced for a defense-in-depth test", cancelledById: byId, cancelledAt: new Date() },
  });
}

describe("Phase 4: assertProjectActive also freezes Stage 4/5 writes (ADR 0018, D1) [defense in depth]", () => {
  it("409s assigning a manufacturer", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const techPack = await createTechPack(designer, project.id);
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});
    const decided = await management.post(`/tech-packs/${techPack.id}/versions/1/decision`).send({ decision: "APPROVED" });
    const protoRequestId = decided.body.protoRequest.id as string;
    const manufacturer = await pmo.post("/manufacturers").send({ name: `D1 P4 ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);

    await forceCancelled(project.id, pmoId);

    const res = await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id });
    expect(res.status).toBe(409);
  });

  it("409s uploading a PO", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const { agent: finance, id: financeId } = await createTestUser(app, "FINANCE");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    await addMember(project.id, financeId);
    const techPack = await createTechPack(designer, project.id);
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});
    const decided = await management.post(`/tech-packs/${techPack.id}/versions/1/decision`).send({ decision: "APPROVED" });
    const protoRequestId = decided.body.protoRequest.id as string;
    const manufacturer = await pmo.post("/manufacturers").send({ name: `D1 P4 ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);
    await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id });

    await forceCancelled(project.id, pmoId);

    const res = await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po"), "po.pdf");
    expect(res.status).toBe(409);
  });

  it("409s confirming the Proto Request", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const { agent: finance, id: financeId } = await createTestUser(app, "FINANCE");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    await addMember(project.id, financeId);
    const techPack = await createTechPack(designer, project.id);
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});
    const decided = await management.post(`/tech-packs/${techPack.id}/versions/1/decision`).send({ decision: "APPROVED" });
    const protoRequestId = decided.body.protoRequest.id as string;
    const manufacturer = await pmo.post("/manufacturers").send({ name: `D1 P4 ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);
    await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id });
    await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po"), "po.pdf");

    await forceCancelled(project.id, pmoId);

    const res = await pmo.post(`/proto-requests/${protoRequestId}/confirm`).send({ agreedDeliveryDate: "2027-01-15" });
    expect(res.status).toBe(409);
  });

  async function setUpQueuedProtoWork() {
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
    const decided = await management.post(`/tech-packs/${techPack.id}/versions/1/decision`).send({ decision: "APPROVED" });
    const protoRequestId = decided.body.protoRequest.id as string;
    const manufacturer = await pmo.post("/manufacturers").send({ name: `D1 P4 ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);
    await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id });
    await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po"), "po.pdf");
    const confirmed = await pmo.post(`/proto-requests/${protoRequestId}/confirm`).send({ agreedDeliveryDate: "2027-01-15" });
    const protoWorkId = confirmed.body.protoWork.id as string;
    return { pmo, pmoId, merchandiser, merchandiserId, project, protoWorkId };
  }

  it("409s assigning a merchandiser", async () => {
    const { pmo, pmoId, merchandiserId, project, protoWorkId } = await setUpQueuedProtoWork();
    await forceCancelled(project.id, pmoId);

    expect((await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId })).status).toBe(409);
  });

  it("409s reconfirming the delivery date", async () => {
    const { pmo, pmoId, merchandiser, merchandiserId, project, protoWorkId } = await setUpQueuedProtoWork();
    await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId });
    await forceCancelled(project.id, pmoId);

    const res = await merchandiser.post(`/proto-work/${protoWorkId}/delivery-confirmations`).send({ deliveryDate: "2027-02-01" });
    expect(res.status).toBe(409);
  });

  it("409s posting a chat update", async () => {
    const { pmo, pmoId, merchandiser, merchandiserId, project, protoWorkId } = await setUpQueuedProtoWork();
    await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId });
    await forceCancelled(project.id, pmoId);

    const res = await merchandiser.post(`/proto-work/${protoWorkId}/updates`).send({ body: "hello" });
    expect(res.status).toBe(409);
  });

  it("409s completing the Proto Work", async () => {
    const { pmo, pmoId, merchandiser, merchandiserId, project, protoWorkId } = await setUpQueuedProtoWork();
    await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId });
    await forceCancelled(project.id, pmoId);

    const res = await merchandiser.post(`/proto-work/${protoWorkId}/complete`);
    expect(res.status).toBe(409);
  });
});

describe("Phase 4: a CANCELLED Project disappears from tasks (ADR 0018, D1)", () => {
  it("PRODUCT_DESIGNER: CREATE_TECH_PACK clears once cancelled", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);

    const before = await designer.get("/me/tasks");
    expect(before.body.some((t: { type: string }) => t.type === "CREATE_TECH_PACK")).toBe(true);

    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "x" });

    const after = await designer.get("/me/tasks");
    expect(after.body.some((t: { type: string }) => t.type === "CREATE_TECH_PACK")).toBe(false);
  });

  it("PRODUCT_DESIGNER: UPLOAD_FIRST_VERSION clears once the Project is force-cancelled", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    const zeroVersionTechPack = await prisma.techPack.create({
      data: { project: { connect: { id: project.id } }, createdBy: { connect: { id: designerId } } },
    });
    createdTechPackIds.push(zeroVersionTechPack.id);

    const before = await designer.get("/me/tasks");
    expect(before.body.some((t: { type: string }) => t.type === "UPLOAD_FIRST_VERSION")).toBe(true);

    await forceCancelled(project.id, pmoId);

    const after = await designer.get("/me/tasks");
    expect(after.body.some((t: { type: string }) => t.type === "UPLOAD_FIRST_VERSION")).toBe(false);
  });

  it("ENGINEERING: REVIEW_VERSION clears once the Project is force-cancelled", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    await createTechPack(designer, project.id);

    const before = await engineering.get("/me/tasks");
    expect(before.body.some((t: { type: string }) => t.type === "REVIEW_VERSION")).toBe(true);

    await forceCancelled(project.id, pmoId);

    const after = await engineering.get("/me/tasks");
    expect(after.body.some((t: { type: string }) => t.type === "REVIEW_VERSION")).toBe(false);
  });

  it("MANAGEMENT: DECIDE_VERSION clears once the Project is force-cancelled", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const techPack = await createTechPack(designer, project.id);
    await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({});

    // MANAGEMENT is see-all and unscoped here (no per-actor Project
    // membership to filter by), so this file's *other* tests' own pending
    // decisions are also in the list - match on this Tech Pack specifically,
    // not just "any DECIDE_VERSION task exists at all".
    const isThisOne = (t: { type: string; techPackId?: string }) =>
      t.type === "DECIDE_VERSION" && t.techPackId === techPack.id;

    const before = await management.get("/me/tasks");
    expect(before.body.some(isThisOne)).toBe(true);

    await forceCancelled(project.id, pmoId);

    const after = await management.get("/me/tasks");
    expect(after.body.some(isThisOne)).toBe(false);
  });

  it("PMO: WAITING_FOR_DESIGN and ADD_PRODUCT_DESIGNER clear once cancelled", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);

    const before = await pmo.get("/me/tasks");
    expect(before.body.some((t: { type: string }) => t.type === "WAITING_FOR_DESIGN")).toBe(true);
    expect(before.body.some((t: { type: string }) => t.type === "ADD_PRODUCT_DESIGNER")).toBe(true);

    await pmo.post(`/projects/${project.id}/cancel`).send({ reason: "x" });

    const after = await pmo.get("/me/tasks");
    expect(after.body.some((t: { type: string; projectId: string }) => t.type === "WAITING_FOR_DESIGN" && t.projectId === project.id)).toBe(false);
    expect(after.body.some((t: { type: string; projectId: string }) => t.type === "ADD_PRODUCT_DESIGNER" && t.projectId === project.id)).toBe(false);
  });

  it("ADMIN: ADD_PMO clears once the Project is force-cancelled", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const project = await createProject(pmo);
    // Simulates the only way a Project ends up with no active PMO member at
    // all (ADR 0017 point 7's own migration-leftover/gap scenario) - remove
    // the creator's membership row directly, bypassing removeMember's own
    // last-PMO guard, same as that guard's own test fixtures do.
    await prisma.projectMember.deleteMany({ where: { projectId: project.id, userId: pmoId } });

    const before = await admin.get("/me/tasks");
    expect(before.body.some((t: { type: string; projectId: string }) => t.type === "ADD_PMO" && t.projectId === project.id)).toBe(true);

    await forceCancelled(project.id, pmoId);

    const after = await admin.get("/me/tasks");
    expect(after.body.some((t: { type: string; projectId: string }) => t.type === "ADD_PMO" && t.projectId === project.id)).toBe(false);
  });
});
