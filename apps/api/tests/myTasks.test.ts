import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { UserRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/repositories/prismaClient";
import { createTestUser } from "./helpers/auth";
import { cleanupSopFixtures } from "./helpers/cleanup";
import { addMember } from "./helpers/membership";

const app = createApp();

const createdProjectIds: string[] = [];
const createdTechPackIds: string[] = [];
const createdManufacturerIds: string[] = [];

afterAll(async () => {
  await cleanupSopFixtures({
    projectIds: createdProjectIds,
    techPackIds: createdTechPackIds,
    manufacturerIds: createdManufacturerIds,
  });
});

type Agent = Awaited<ReturnType<typeof createTestUser>>["agent"];

async function createProject(agent: Agent) {
  const res = await agent.post("/projects").send({ name: "Tasks Host Project", productName: "Widget" });
  createdProjectIds.push(res.body.id);
  return res.body as { id: string; code: string };
}

async function createTechPack(agent: Agent, projectId: string) {
  const res = await agent
    .post("/tech-packs")
    .field("projectId", projectId)
    .attach("files", Buffer.from("tech pack bytes"), "spec.pdf");
  if (res.status === 201) createdTechPackIds.push(res.body.id);
  return res;
}

async function uploadVersion(agent: Agent, techPackId: string) {
  return agent
    .post(`/tech-packs/${techPackId}/versions`)
    .attach("files", Buffer.from("revision bytes"), "revision.pdf");
}

function remark(agent: Agent, techPackId: string, versionNumber: number, body: string) {
  return agent.post(`/tech-packs/${techPackId}/versions/${versionNumber}/remarks`).send({ body });
}

function confirmVersion(agent: Agent, techPackId: string, versionNumber: number) {
  return agent.post(`/tech-packs/${techPackId}/versions/${versionNumber}/confirm`).send({});
}

function decide(agent: Agent, techPackId: string, versionNumber: number, body: Record<string, unknown>) {
  return agent.post(`/tech-packs/${techPackId}/versions/${versionNumber}/decision`).send(body);
}

interface Task {
  type: string;
  techPackId?: string;
  projectId: string;
  protoRequestId?: string;
  protoWorkId?: string;
  occurredAt: string;
  overdue: boolean;
}

async function tasksFor(agent: Agent): Promise<Task[]> {
  const res = await agent.get("/me/tasks");
  expect(res.status).toBe(200);
  return res.body as Task[];
}

function taskTypesFor(tasks: Task[], techPackId: string) {
  return tasks.filter((t) => t.techPackId === techPackId).map((t) => t.type);
}

describe("GET /me/tasks (ADR 0014)", () => {
  it("is always empty for ADMIN (ADR 0015 adds Slice B tasks for FINANCE/MERCHANDISER instead)", async () => {
    const { agent } = await createTestUser(app, "ADMIN");
    // ADR 0019 (N8): a fresh test database starts with zero Management
    // users at all, which would otherwise make MANAGEMENT_UNAVAILABLE fire
    // here too - a true reading of that empty state, but not what this test
    // is about. One active Management user is the normal, properly-staffed
    // baseline every other test implicitly assumes; creating one here makes
    // that assumption explicit instead of accidentally true.
    await createTestUser(app, "MANAGEMENT");
    expect(await tasksFor(agent)).toEqual([]);
  });

  it.each(["FINANCE", "MERCHANDISER"] as UserRole[])("is empty for a fresh %s with no fixtures", async (role) => {
    const { agent } = await createTestUser(app, role);
    expect(await tasksFor(agent)).toEqual([]);
  });

  it("PRODUCT_DESIGNER: a non-member never gets a task for the Project at all (ADR 0013)", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: outsider } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await createTechPack(designer, project.id);

    expect(await tasksFor(outsider)).toEqual([]);
  });

  // B1 (bug): a Project with no active Tech Pack at all previously produced
  // no task for its PRODUCT_DESIGNER members - only a rejection's successor
  // (already a TechPack row, just a zero-version one) ever got one.
  it("PRODUCT_DESIGNER sees 'Create Tech Pack' for a member Project with no active Tech Pack", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);

    const tasks = await tasksFor(designer);
    const createTasks = tasks.filter((t) => t.type === "CREATE_TECH_PACK" && t.projectId === project.id);
    expect(createTasks).toHaveLength(1);
  });

  it("is not shown to a non-member, even for a Project with no Tech Pack (ADR 0013)", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: outsider } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);

    const tasks = await tasksFor(outsider);
    expect(tasks.some((t) => t.type === "CREATE_TECH_PACK" && t.projectId === project.id)).toBe(false);
  });

  it("appears as soon as a designer is added to an existing Project with no Tech Pack yet", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);

    // Not a member yet - no task, same as the dedicated non-member test above.
    expect((await tasksFor(designer)).some((t) => t.type === "CREATE_TECH_PACK")).toBe(false);

    await addMember(project.id, designerId);

    const tasks = await tasksFor(designer);
    expect(tasks.some((t) => t.type === "CREATE_TECH_PACK" && t.projectId === project.id)).toBe(true);
  });

  it("clears once a Tech Pack is created, and doesn't double up with UPLOAD_FIRST_VERSION", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    expect((await tasksFor(designer)).some((t) => t.type === "CREATE_TECH_PACK")).toBe(true);

    await createTechPack(designer, project.id);

    const tasks = await tasksFor(designer);
    expect(tasks.some((t) => t.type === "CREATE_TECH_PACK" && t.projectId === project.id)).toBe(false);
  });

  it("does not reappear for the Project once a rejection's successor exists (that gets UPLOAD_FIRST_VERSION instead)", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const created = await createTechPack(designer, project.id);
    const techPackId = created.body.id as string;
    expect((await confirmVersion(engineering, techPackId, 1)).status).toBe(201);

    const rejected = await decide(management, techPackId, 1, { decision: "REJECTED", notes: "redo the BOM" });
    expect(rejected.status).toBe(201);
    const successorId = rejected.body.techPack.id as string;
    createdTechPackIds.push(successorId);

    const tasks = await tasksFor(designer);
    expect(tasks.some((t) => t.type === "CREATE_TECH_PACK" && t.projectId === project.id)).toBe(false);
    expect(taskTypesFor(tasks, successorId)).toEqual(["UPLOAD_FIRST_VERSION"]);
  });

  it("PRODUCT_DESIGNER sees 'Upload v1' for a successor created after a rejection", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const created = await createTechPack(designer, project.id);
    const techPackId = created.body.id as string;
    expect((await confirmVersion(engineering, techPackId, 1)).status).toBe(201);

    const rejected = await decide(management, techPackId, 1, { decision: "REJECTED", notes: "redo the BOM" });
    expect(rejected.status).toBe(201);
    const successorId = rejected.body.techPack.id as string;
    createdTechPackIds.push(successorId);

    expect(taskTypesFor(await tasksFor(designer), successorId)).toEqual(["UPLOAD_FIRST_VERSION"]);
  });

  it("remark authorship decides whose turn it is: designer vs engineer tasks flip both ways", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const created = await createTechPack(designer, project.id);
    const techPackId = created.body.id as string;

    // Fresh upload, no remarks yet: Engineering has "Review", designer has nothing.
    expect(taskTypesFor(await tasksFor(engineering), techPackId)).toEqual(["REVIEW_VERSION"]);
    expect(taskTypesFor(await tasksFor(designer), techPackId)).toEqual([]);

    // Engineering leaves a remark: now it's the designer's turn, Engineering
    // is waiting and their own "Review" task is suppressed.
    expect((await remark(engineering, techPackId, 1, "please revise the BOM")).status).toBe(201);
    expect(taskTypesFor(await tasksFor(engineering), techPackId)).toEqual([]);
    expect(taskTypesFor(await tasksFor(designer), techPackId)).toEqual(["ADDRESS_REMARKS"]);

    // Designer replies: it's Engineering's turn again, designer's task clears.
    expect((await remark(designer, techPackId, 1, "fixed, please re-check")).status).toBe(201);
    expect(taskTypesFor(await tasksFor(engineering), techPackId)).toEqual(["REVIEW_VERSION"]);
    expect(taskTypesFor(await tasksFor(designer), techPackId)).toEqual([]);
  });

  it("ENGINEERING's 'Review' task clears once confirmed, and MANAGEMENT's 'Decide' appears in its place", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const created = await createTechPack(designer, project.id);
    const techPackId = created.body.id as string;

    expect(taskTypesFor(await tasksFor(management), techPackId)).toEqual([]);

    expect((await confirmVersion(engineering, techPackId, 1)).status).toBe(201);

    expect(taskTypesFor(await tasksFor(engineering), techPackId)).toEqual([]);
    expect(taskTypesFor(await tasksFor(management), techPackId)).toEqual(["DECIDE_VERSION"]);

    // A newer, unconfirmed version hides Management's task again (the real
    // latest version isn't the one that's confirmed any more).
    expect((await uploadVersion(designer, techPackId)).status).toBe(201);
    expect(taskTypesFor(await tasksFor(management), techPackId)).toEqual([]);
    // ...and brings Engineering's "Review" back for the new version.
    expect(taskTypesFor(await tasksFor(engineering), techPackId)).toEqual(["REVIEW_VERSION"]);
  });

  it("MANAGEMENT's 'Decide' task clears once a decision is made", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const created = await createTechPack(designer, project.id);
    const techPackId = created.body.id as string;
    expect((await confirmVersion(engineering, techPackId, 1)).status).toBe(201);
    expect(taskTypesFor(await tasksFor(management), techPackId)).toEqual(["DECIDE_VERSION"]);

    expect((await decide(management, techPackId, 1, { decision: "APPROVED" })).status).toBe(201);

    expect(taskTypesFor(await tasksFor(management), techPackId)).toEqual([]);
  });

  it("PMO's 'Waiting for design' clears the moment any TechPack exists on the Project", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);

    // Filtered by type, not an exact-equality snapshot: a Project with
    // neither a TechPack nor an active designer member also gets
    // ADD_PRODUCT_DESIGNER at this point (see the dedicated tests below) -
    // this test only cares about WAITING_FOR_DESIGN specifically.
    const beforeTypes = (await tasksFor(pmo)).filter((t) => t.projectId === project.id).map((t) => t.type);
    expect(beforeTypes).toContain("WAITING_FOR_DESIGN");

    await addMember(project.id, designerId);
    await createTechPack(designer, project.id);

    const afterTypes = (await tasksFor(pmo)).filter((t) => t.projectId === project.id).map((t) => t.type);
    expect(afterTypes).not.toContain("WAITING_FOR_DESIGN");
  });

  // PMO's "Add a Product Designer" task - same computed-task pattern as B1,
  // but keyed on membership, not Tech Pack state (see #18).
  it("PMO sees 'Add a Product Designer' for a Project with no active designer member", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);

    const types = (await tasksFor(pmo)).filter((t) => t.projectId === project.id).map((t) => t.type);
    expect(types).toContain("ADD_PRODUCT_DESIGNER");
  });

  it("clears as soon as a PRODUCT_DESIGNER is added as a member", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    expect((await tasksFor(pmo)).some((t) => t.type === "ADD_PRODUCT_DESIGNER" && t.projectId === project.id)).toBe(
      true,
    );

    await addMember(project.id, designerId);

    expect((await tasksFor(pmo)).some((t) => t.type === "ADD_PRODUCT_DESIGNER" && t.projectId === project.id)).toBe(
      false,
    );
  });

  it("still fires even once a Tech Pack already exists, as long as there's no active designer member", async () => {
    // Independent of CREATE_TECH_PACK/WAITING_FOR_DESIGN on purpose: a
    // Project can have design work already underway and still need a
    // designer added back, if the one who did it is gone.
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await createTechPack(designer, project.id);
    expect((await tasksFor(pmo)).some((t) => t.type === "ADD_PRODUCT_DESIGNER" && t.projectId === project.id)).toBe(
      false,
    );

    // ADR 0019 (N8, row 3): this designer is the last active PRODUCT_DESIGNER
    // on a Project with an active Tech Pack, so deactivating them is blocked
    // by default now - `force: true` is this test's own proof that the
    // ADD_PRODUCT_DESIGNER task still reappears once the override goes
    // through, same as it already did before this ADR.
    expect((await admin.post(`/users/${designerId}/deactivate`).send({ force: true })).status).toBe(200);

    expect((await tasksFor(pmo)).some((t) => t.type === "ADD_PRODUCT_DESIGNER" && t.projectId === project.id)).toBe(
      true,
    );

    await admin.post(`/users/${designerId}/reactivate`);
  });

  // U3: every task carries the timestamp of whichever event actually
  // created it, so MyTasksPage can sort "newest first" - and is never
  // flagged overdue, since the SOP only describes a deadline for Stage 5's
  // delivery-date reconfirmation (see the dedicated Slice B test below).
  it("carries a parseable occurredAt and overdue: false (U3)", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);

    const task = (await tasksFor(designer)).find(
      (t) => t.type === "CREATE_TECH_PACK" && t.projectId === project.id,
    );

    expect(task).toBeDefined();
    expect(task?.overdue).toBe(false);
    expect(Number.isNaN(new Date(task!.occurredAt).getTime())).toBe(false);
  });

  // U3: the timestamp must track whoever spoke *last*, same as whose turn
  // it is (tested above) - a stale "first remark" timestamp would sort
  // this task as older than it actually is.
  it("ADDRESS_REMARKS' occurredAt tracks the latest remark, not an earlier one (U3)", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);
    const created = await createTechPack(designer, project.id);
    const techPackId = created.body.id as string;

    expect((await remark(engineering, techPackId, 1, "first remark")).status).toBe(201);
    const afterFirst = (await tasksFor(designer)).find((t) => t.techPackId === techPackId);
    expect(afterFirst?.type).toBe("ADDRESS_REMARKS");

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await remark(engineering, techPackId, 1, "actually, also check the tolerance")).status).toBe(201);
    const afterSecond = (await tasksFor(designer)).find((t) => t.techPackId === techPackId);

    expect(new Date(afterSecond!.occurredAt).getTime()).toBeGreaterThan(
      new Date(afterFirst!.occurredAt).getTime(),
    );
  });
});

describe("GET /me/tasks - Slice B (ADR 0015)", () => {
  async function approveTechPack() {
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
    const created = await createTechPack(designer, project.id);
    const techPackId = created.body.id as string;
    expect((await confirmVersion(engineering, techPackId, 1)).status).toBe(201);
    const decided = await decide(management, techPackId, 1, { decision: "APPROVED" });
    expect(decided.status).toBe(201);
    return { pmo, finance, financeId, merchandiser, merchandiserId, protoRequestId: decided.body.protoRequest.id as string };
  }

  async function assignManufacturer(pmo: Agent, protoRequestId: string) {
    // ADR 0018 (N5, #37): names are unique now - a fresh one per call.
    const manufacturer = await pmo.post("/manufacturers").send({ name: `Acme Fabrication ${randomUUID()}` });
    createdManufacturerIds.push(manufacturer.body.id);
    const res = await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({
      manufacturerId: manufacturer.body.id,
    });
    expect(res.status).toBe(201);
  }

  it("PMO sees 'Assign manufacturer' for a freshly approved Proto Request", async () => {
    const { pmo, protoRequestId } = await approveTechPack();

    const types = (await tasksFor(pmo))
      .filter((t) => t.protoRequestId === protoRequestId)
      .map((t) => t.type);

    expect(types).toEqual(["ASSIGN_MANUFACTURER"]);
  });

  it("FINANCE sees 'Upload PO' once a manufacturer is assigned; PMO's task becomes 'Confirm' once it's uploaded", async () => {
    const { pmo, finance, protoRequestId } = await approveTechPack();
    await assignManufacturer(pmo, protoRequestId);

    expect(
      (await tasksFor(finance)).filter((t) => t.protoRequestId === protoRequestId).map((t) => t.type),
    ).toEqual(["UPLOAD_PO"]);
    // PMO's own task has already cleared (manufacturer assigned) and hasn't
    // appeared again yet (no PO to confirm) - nothing for them to do here.
    expect((await tasksFor(pmo)).filter((t) => t.protoRequestId === protoRequestId)).toEqual([]);

    const uploaded = await finance
      .post(`/proto-requests/${protoRequestId}/po`)
      .attach("files", Buffer.from("po bytes"), "po.pdf");
    expect(uploaded.status).toBe(201);

    expect((await tasksFor(finance)).filter((t) => t.protoRequestId === protoRequestId)).toEqual([]);
    expect(
      (await tasksFor(pmo)).filter((t) => t.protoRequestId === protoRequestId).map((t) => t.type),
    ).toEqual(["CONFIRM_PROTO_REQUEST"]);
  });

  it("PMO sees 'Assign merchandiser' once confirmed, clearing once assigned", async () => {
    const { pmo, finance, merchandiserId, protoRequestId } = await approveTechPack();
    await assignManufacturer(pmo, protoRequestId);
    await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po bytes"), "po.pdf");
    const confirmed = await pmo
      .post(`/proto-requests/${protoRequestId}/confirm`)
      .send({ agreedDeliveryDate: "2027-01-15" });
    expect(confirmed.status).toBe(201);
    const protoWorkId = confirmed.body.protoWork.id as string;

    expect(
      (await tasksFor(pmo)).filter((t) => t.protoWorkId === protoWorkId).map((t) => t.type),
    ).toEqual(["ASSIGN_MERCHANDISER"]);

    const assigned = await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId });
    expect(assigned.status).toBe(201);

    expect((await tasksFor(pmo)).filter((t) => t.protoWorkId === protoWorkId)).toEqual([]);
  });

  it("MERCHANDISER sees 'Reconfirm delivery date' once the reconfirmation interval has elapsed, clearing on a fresh confirmation", async () => {
    const { pmo, finance, merchandiser, merchandiserId, protoRequestId } = await approveTechPack();
    await assignManufacturer(pmo, protoRequestId);
    await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po bytes"), "po.pdf");
    const confirmed = await pmo
      .post(`/proto-requests/${protoRequestId}/confirm`)
      .send({ agreedDeliveryDate: "2027-01-15" });
    const protoWorkId = confirmed.body.protoWork.id as string;
    await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId });

    // Freshly assigned - not stale yet.
    expect((await tasksFor(merchandiser)).filter((t) => t.protoWorkId === protoWorkId)).toEqual([]);

    // Back-date the assignment past the 7-day reconfirmation interval
    // (taskService.DELIVERY_RECONFIRMATION_INTERVAL_DAYS) - direct write,
    // bypassing the API, since nothing in the API moves time.
    const staleAssignedAt = new Date();
    staleAssignedAt.setDate(staleAssignedAt.getDate() - 8);
    await prisma.protoWork.update({ where: { id: protoWorkId }, data: { assignedAt: staleAssignedAt } });

    const staleTasks = (await tasksFor(merchandiser)).filter((t) => t.protoWorkId === protoWorkId);
    expect(staleTasks.map((t) => t.type)).toEqual(["RECONFIRM_DELIVERY_DATE"]);
    // U3: the one task type that's pinned first as overdue, since existing
    // at all already means the reconfirmation interval has passed.
    expect(staleTasks[0].overdue).toBe(true);
    expect(new Date(staleTasks[0].occurredAt).getTime()).toBe(staleAssignedAt.getTime());

    const reconfirmed = await merchandiser
      .post(`/proto-work/${protoWorkId}/delivery-confirmations`)
      .send({ deliveryDate: "2027-02-01" });
    expect(reconfirmed.status).toBe(201);

    expect((await tasksFor(merchandiser)).filter((t) => t.protoWorkId === protoWorkId)).toEqual([]);
  });
});

describe("GET /me/tasks - ADR 0017: PMO is project-scoped, ADMIN gets the ADD_PMO safety net", () => {
  it("a PMO who is not a member of a Project sees none of its tasks", async () => {
    const { agent: owner } = await createTestUser(app, "PMO");
    const { agent: outsider } = await createTestUser(app, "PMO");
    const project = await createProject(owner);

    const ownerTypes = (await tasksFor(owner)).filter((t) => t.projectId === project.id).map((t) => t.type);
    expect(ownerTypes.length).toBeGreaterThan(0);

    const outsiderTasks = (await tasksFor(outsider)).filter((t) => t.projectId === project.id);
    expect(outsiderTasks).toEqual([]);
  });

  it("a PMO added as a member picks up that Project's tasks immediately", async () => {
    const { agent: owner } = await createTestUser(app, "PMO");
    const { agent: second, id: secondId } = await createTestUser(app, "PMO");
    const project = await createProject(owner);
    expect((await tasksFor(second)).filter((t) => t.projectId === project.id)).toEqual([]);

    await addMember(project.id, secondId);

    const secondTypes = (await tasksFor(second)).filter((t) => t.projectId === project.id).map((t) => t.type);
    expect(secondTypes).toContain("WAITING_FOR_DESIGN");
  });

  it("ADMIN sees 'Add a PMO' for a Project with no active PMO member, clearing once one is added", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: secondPmoId } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    expect((await tasksFor(admin)).some((t) => t.type === "ADD_PMO" && t.projectId === project.id)).toBe(false);

    // Leaves the Project with zero active PMO members directly, bypassing
    // removeMember's own last-PMO guard (that guard is about *membership*
    // removal; deactivation itself is the gap point 5 of the ADR defers to
    // N8 - this task is the safety net for exactly that gap).
    await prisma.user.update({ where: { id: pmoId }, data: { isActive: false } });

    const types = (await tasksFor(admin)).filter((t) => t.projectId === project.id).map((t) => t.type);
    expect(types).toContain("ADD_PMO");

    await addMember(project.id, secondPmoId);
    const afterTypes = (await tasksFor(admin)).filter((t) => t.projectId === project.id).map((t) => t.type);
    expect(afterTypes).not.toContain("ADD_PMO");
  });
});
