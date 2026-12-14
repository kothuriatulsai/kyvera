import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/repositories/prismaClient";
import { cleanupSopFixtures } from "./helpers/cleanup";
import { createTestUser } from "./helpers/auth";
import { addMember } from "./helpers/membership";

// ADR 0019 (N8): the invariant audit - every "someone is responsible"
// pointer this codebase didn't already protect, plus the "Deactivate
// anyway" override mechanism for the five that are also security-sensitive
// (ADR 0011's last-admin rule is pre-existing and unaffected by this ADR,
// so it isn't re-tested here).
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
  const res = await agent.post("/projects").send({ name: `N8 Host Project ${randomUUID()}`, productName: "Widget" });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  createdProjectIds.push(res.body.id);
  return res.body as { id: string; code: string; name: string };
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

/** PMO + a fresh Project with an active, unapproved Tech Pack, and one
 * designer/engineer member each - the shared fixture rows 3 and 4 build on. */
async function setUpProjectWithActiveTechPack() {
  const { agent: pmo } = await createTestUser(app, "PMO");
  const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
  const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
  const project = await createProject(pmo);
  await addMember(project.id, designerId);
  await addMember(project.id, engineeringId);
  const techPack = await createTechPack(designer, project.id);
  return { pmo, designer, designerId, engineering, engineeringId, project, techPack };
}

/** The full Stage 4/5 chain through to an assigned (uncompleted) Proto
 * Work - the fixture row 1's Merchandiser tests build on. */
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
  expect((await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({})).status).toBe(201);
  const decided = await management
    .post(`/tech-packs/${techPack.id}/versions/1/decision`)
    .send({ decision: "APPROVED" });
  expect(decided.status).toBe(201);
  const protoRequestId = decided.body.protoRequest.id as string;

  const manufacturer = await pmo.post("/manufacturers").send({ name: `N8 Fabrication ${randomUUID()}` });
  expect(manufacturer.status).toBe(201);
  createdManufacturerIds.push(manufacturer.body.id);

  expect(
    (await pmo.post(`/proto-requests/${protoRequestId}/manufacturer`).send({ manufacturerId: manufacturer.body.id }))
      .status,
  ).toBe(201);
  expect(
    (await finance.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po bytes"), "po.pdf"))
      .status,
  ).toBe(201);
  const confirmed = await pmo
    .post(`/proto-requests/${protoRequestId}/confirm`)
    .send({ agreedDeliveryDate: "2027-01-15" });
  expect(confirmed.status).toBe(201);
  const protoWorkId = confirmed.body.protoWork.id as string;

  const assigned = await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId });
  expect(assigned.status).toBe(201);

  return { pmo, merchandiser, merchandiserId, project, protoWorkId };
}

// ---------------------------------------------------------------------------
// Row 1: the assigned Merchandiser - the one new gap (change-role), plus the
// "Deactivate anyway" override's own safety-net transitions.
// ---------------------------------------------------------------------------

describe("Row 1: assigned Merchandiser on an uncompleted Proto Work", () => {
  it("blocks changing their role away from MERCHANDISER (the gap - route-gate would otherwise silently strand it)", async () => {
    const { merchandiserId, protoWorkId } = await setUpAssignedProtoWork();
    const { agent: admin } = await createTestUser(app, "ADMIN");

    const res = await admin.patch(`/users/${merchandiserId}/role`).send({ role: "FINANCE" });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain("assigned Merchandiser");
    expect(res.body.protoWorks).toEqual([expect.objectContaining({ id: protoWorkId })]);
  });

  it("deactivate without force 409s, structured with the Proto Work", async () => {
    const { merchandiserId, protoWorkId } = await setUpAssignedProtoWork();
    const { agent: admin } = await createTestUser(app, "ADMIN");

    const res = await admin.post(`/users/${merchandiserId}/deactivate`).send({});

    expect(res.status).toBe(409);
    expect(res.body.protoWorks).toEqual([expect.objectContaining({ id: protoWorkId })]);
  });

  it('"Deactivate anyway" resets the Proto Work to QUEUED, keeps assignment history, notifies PMO, and audits the override', async () => {
    const { pmo, merchandiser, merchandiserId, project, protoWorkId } = await setUpAssignedProtoWork();
    const { agent: admin } = await createTestUser(app, "ADMIN");

    const res = await admin.post(`/users/${merchandiserId}/deactivate`).send({ force: true });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.isActive).toBe(false);

    const protoWork = await prisma.protoWork.findUniqueOrThrow({ where: { id: protoWorkId } });
    expect(protoWork.status).toBe("QUEUED");
    expect(protoWork.assignedMerchandiserId).toBeNull();

    const history = await prisma.protoWorkAssignmentHistory.findMany({
      where: { protoWorkId },
      orderBy: { at: "asc" },
    });
    expect(history.map((h) => h.action)).toEqual(["ASSIGNED", "UNASSIGNED"]);
    expect(history[1].merchandiserId).toBe(merchandiserId);

    const audit = await prisma.forcedDeactivation.findFirst({ where: { userId: merchandiserId } });
    expect(audit).not.toBeNull();
    expect(audit?.consequences).toContain("assigned Merchandiser");

    const pmoNotifications = await prisma.notification.findMany({
      where: { type: "PROTO_WORK_REASSIGNMENT_NEEDED" },
    });
    expect(pmoNotifications.length).toBeGreaterThan(0);

    // The reset Proto Work reappears in the Work Queue (ASSIGN_MERCHANDISER) -
    // no new code needed for this, same live-computed task as always.
    const tasks = await pmo.get("/me/tasks");
    expect(tasks.body.some((t: { type: string; protoWorkId?: string }) => t.type === "ASSIGN_MERCHANDISER" && t.protoWorkId === protoWorkId)).toBe(true);

    // Reassigning it to a fresh Merchandiser still works normally afterward.
    const { id: secondMerchandiserId } = await createTestUser(app, "MERCHANDISER");
    await addMember(project.id, secondMerchandiserId);
    const reassigned = await pmo.post(`/proto-work/${protoWorkId}/assign`).send({ merchandiserId: secondMerchandiserId });
    expect(reassigned.status).toBe(201);

    void merchandiser; // unused, kept for fixture symmetry
  });
});

// ---------------------------------------------------------------------------
// Row 2: last active PMO member - ADR 0017 point 5's own deferred gap.
// ---------------------------------------------------------------------------

describe("Row 2: last active PMO member of a Project", () => {
  it("blocks changing the last PMO's role away from PMO, listing the Project", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const project = await createProject(pmo);

    const res = await admin.patch(`/users/${pmoId}/role`).send({ role: "FINANCE" });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain("PMO");
    expect(res.body.projects).toEqual([expect.objectContaining({ id: project.id, code: project.code })]);
  });

  it("deactivate without force 409s; with force: true, deactivates and ADD_PMO reappears for ADMIN", async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);

    const blocked = await admin.post(`/users/${pmoId}/deactivate`).send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.projects).toEqual([expect.objectContaining({ id: project.id })]);

    const forced = await admin.post(`/users/${pmoId}/deactivate`).send({ force: true });
    expect(forced.status, JSON.stringify(forced.body)).toBe(200);

    const audit = await prisma.forcedDeactivation.findFirst({ where: { userId: pmoId } });
    expect(audit).not.toBeNull();

    const tasks = await admin.get("/me/tasks");
    expect(tasks.body.some((t: { type: string; projectId?: string }) => t.type === "ADD_PMO" && t.projectId === project.id)).toBe(
      true,
    );
  });

  it("allows deactivation once a second PMO is on the Project", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: secondPmoId } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    await addMember(project.id, secondPmoId);

    const res = await admin.post(`/users/${pmoId}/deactivate`).send({});
    expect(res.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// Row 3: last active PRODUCT_DESIGNER on a Project with an active Tech Pack.
// ---------------------------------------------------------------------------

describe("Row 3: last active PRODUCT_DESIGNER on a Project with an active Tech Pack", () => {
  it("blocks removing them from the Team", async () => {
    const { pmo, designerId, project } = await setUpProjectWithActiveTechPack();

    const res = await pmo.post(`/projects/${project.id}/members/${designerId}/remove`).send({});

    expect(res.status).toBe(409);
    expect(res.body.error).toContain("PRODUCT_DESIGNER");
    expect(res.body.projects).toEqual([expect.objectContaining({ id: project.id })]);
  });

  it("blocks changing their role away, system-wide, listing every affected Project", async () => {
    const { designer, designerId, project } = await setUpProjectWithActiveTechPack();
    const { agent: admin } = await createTestUser(app, "ADMIN");
    void designer;

    const res = await admin.patch(`/users/${designerId}/role`).send({ role: "FINANCE" });

    expect(res.status).toBe(409);
    expect(res.body.projects).toEqual([expect.objectContaining({ id: project.id })]);
  });

  it('"Deactivate anyway" deactivates; ADD_PRODUCT_DESIGNER reappears for PMO', async () => {
    const { pmo, designerId, project } = await setUpProjectWithActiveTechPack();
    const { agent: admin } = await createTestUser(app, "ADMIN");

    const forced = await admin.post(`/users/${designerId}/deactivate`).send({ force: true });
    expect(forced.status, JSON.stringify(forced.body)).toBe(200);

    const tasks = await pmo.get("/me/tasks");
    expect(
      tasks.body.some(
        (t: { type: string; projectId?: string }) => t.type === "ADD_PRODUCT_DESIGNER" && t.projectId === project.id,
      ),
    ).toBe(true);
  });

  it("allows removal once the Tech Pack is cancelled - the condition no longer holds", async () => {
    const { pmo, designer, designerId, project, techPack } = await setUpProjectWithActiveTechPack();
    const cancelled = await designer.post(`/tech-packs/${techPack.id}/cancel`).send({ reason: "no longer needed" });
    expect(cancelled.status).toBe(200);

    const res = await pmo.post(`/projects/${project.id}/members/${designerId}/remove`).send({});
    expect(res.status).toBe(204);
  });
});

// ---------------------------------------------------------------------------
// Row 4: last active ENGINEERING member on a Project with an unconfirmed
// latest version - the most urgent row (no ADMIN carve-in on confirm at all).
// ---------------------------------------------------------------------------

describe("Row 4: last active ENGINEERING member with an unconfirmed latest version", () => {
  it("blocks removing them from the Team", async () => {
    const { pmo, engineeringId, project } = await setUpProjectWithActiveTechPack();

    const res = await pmo.post(`/projects/${project.id}/members/${engineeringId}/remove`).send({});

    expect(res.status).toBe(409);
    expect(res.body.error).toContain("ENGINEERING");
    expect(res.body.projects).toEqual([expect.objectContaining({ id: project.id })]);
  });

  it("blocks changing their role away, system-wide", async () => {
    const { engineeringId, project } = await setUpProjectWithActiveTechPack();
    const { agent: admin } = await createTestUser(app, "ADMIN");

    const res = await admin.patch(`/users/${engineeringId}/role`).send({ role: "FINANCE" });

    expect(res.status).toBe(409);
    expect(res.body.projects).toEqual([expect.objectContaining({ id: project.id })]);
  });

  it('"Deactivate anyway" deactivates; ADD_ENGINEER reappears for both PMO and ADMIN', async () => {
    const { pmo, engineeringId, project } = await setUpProjectWithActiveTechPack();
    const { agent: admin } = await createTestUser(app, "ADMIN");

    const forced = await admin.post(`/users/${engineeringId}/deactivate`).send({ force: true });
    expect(forced.status, JSON.stringify(forced.body)).toBe(200);

    const pmoTasks = await pmo.get("/me/tasks");
    expect(
      pmoTasks.body.some((t: { type: string; projectId?: string }) => t.type === "ADD_ENGINEER" && t.projectId === project.id),
    ).toBe(true);

    const adminTasks = await admin.get("/me/tasks");
    expect(
      adminTasks.body.some(
        (t: { type: string; projectId?: string }) => t.type === "ADD_ENGINEER" && t.projectId === project.id,
      ),
    ).toBe(true);
  });

  it("allows removal once the latest version is confirmed - the condition no longer holds", async () => {
    const { pmo, engineering, engineeringId, project, techPack } = await setUpProjectWithActiveTechPack();
    expect((await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({})).status).toBe(201);

    const res = await pmo.post(`/projects/${project.id}/members/${engineeringId}/remove`).send({});
    expect(res.status).toBe(204);
  });
});

// ---------------------------------------------------------------------------
// Row 7: last active MANAGEMENT user, system-wide - the other "no ADMIN
// carve-in" row, found during the audit.
// ---------------------------------------------------------------------------

describe("Row 7: last active MANAGEMENT user, system-wide", () => {
  // This invariant is genuinely system-wide, unlike every other row's
  // Project-scoped one - so, same as `users.test.ts`'s own "refuses to let
  // the sole active admin demote themselves" test does for ADMIN, each test
  // here has to neutralize every *other* active MANAGEMENT user for its own
  // duration (earlier tests/fixtures in this file and others create their
  // own, and nothing deactivates them in between) and restore them after,
  // rather than assuming the fixture it just created is the only one.
  async function withOnlyThisManagementActive<T>(managementId: string, fn: () => Promise<T>): Promise<T> {
    const others = await prisma.user.findMany({
      where: { role: "MANAGEMENT", isActive: true, id: { not: managementId } },
      select: { id: true },
    });
    const otherIds = others.map((u) => u.id);
    await prisma.user.updateMany({ where: { id: { in: otherIds } }, data: { isActive: false } });
    try {
      return await fn();
    } finally {
      await prisma.user.updateMany({ where: { id: { in: otherIds } }, data: { isActive: true } });
    }
  }

  it("blocks changing their role away, unconditionally", async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: managementId } = await createTestUser(app, "MANAGEMENT");

    await withOnlyThisManagementActive(managementId, async () => {
      const res = await admin.patch(`/users/${managementId}/role`).send({ role: "FINANCE" });

      expect(res.status).toBe(409);
      expect(res.body.error).toContain("MANAGEMENT");
    });
  });

  it('"Deactivate anyway" deactivates; the MANAGEMENT_UNAVAILABLE task appears for ADMIN with no Project', async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: managementId } = await createTestUser(app, "MANAGEMENT");

    await withOnlyThisManagementActive(managementId, async () => {
      const blocked = await admin.post(`/users/${managementId}/deactivate`).send({});
      expect(blocked.status).toBe(409);

      const forced = await admin.post(`/users/${managementId}/deactivate`).send({ force: true });
      expect(forced.status, JSON.stringify(forced.body)).toBe(200);

      const tasks = await admin.get("/me/tasks");
      const task = tasks.body.find((t: { type: string }) => t.type === "MANAGEMENT_UNAVAILABLE");
      expect(task).toBeTruthy();
      expect(task.projectId).toBeUndefined();
    });
    // Leaves `managementId` itself deactivated (that's the point of this
    // test) - the `finally` above only restores the *other* users it
    // touched, so no further cleanup is needed here.
  });

  it("DELETE stays a hard block even for a Management user with zero history, no force available", async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: managementId } = await createTestUser(app, "MANAGEMENT");

    await withOnlyThisManagementActive(managementId, async () => {
      const res = await admin.delete(`/users/${managementId}`);

      expect(res.status).toBe(409);
      expect(res.body.error).toContain("MANAGEMENT");
    });
  });

  it("allows deactivation and delete once a second MANAGEMENT user exists", async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: managementId } = await createTestUser(app, "MANAGEMENT");
    await createTestUser(app, "MANAGEMENT");

    const deactivated = await admin.post(`/users/${managementId}/deactivate`).send({});
    expect(deactivated.status).toBe(200);
    await admin.post(`/users/${managementId}/reactivate`).send({});

    const deleted = await admin.delete(`/users/${managementId}`);
    expect(deleted.status).toBe(204);
  });
});

// ---------------------------------------------------------------------------
// Row 8: a Proto Request awaiting a PO, with no active FINANCE member on its
// Project - allowed, not blocked, just a visibility nudge (no override to
// test, since nothing here is ever refused).
// ---------------------------------------------------------------------------

describe("Row 8: Proto Request awaiting a PO, Project has no active FINANCE member", () => {
  /** PMO + an approved Tech Pack's Proto Request, with a manufacturer
   * assigned but deliberately no FINANCE member added to the Project. */
  async function setUpAwaitingPoNoFinance() {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: engineering, id: engineeringId } = await createTestUser(app, "ENGINEERING");
    const { agent: management } = await createTestUser(app, "MANAGEMENT");
    const project = await createProject(pmo);
    await addMember(project.id, designerId);
    await addMember(project.id, engineeringId);

    const techPack = await createTechPack(designer, project.id);
    expect((await engineering.post(`/tech-packs/${techPack.id}/versions/1/confirm`).send({})).status).toBe(201);
    const decided = await management
      .post(`/tech-packs/${techPack.id}/versions/1/decision`)
      .send({ decision: "APPROVED" });
    expect(decided.status).toBe(201);
    const protoRequestId = decided.body.protoRequest.id as string;

    const manufacturer = await pmo.post("/manufacturers").send({ name: `N8 Fab Row8 ${randomUUID()}` });
    expect(manufacturer.status).toBe(201);
    createdManufacturerIds.push(manufacturer.body.id);
    expect(
      (
        await pmo
          .post(`/proto-requests/${protoRequestId}/manufacturer`)
          .send({ manufacturerId: manufacturer.body.id })
      ).status,
    ).toBe(201);

    return { pmo, project, protoRequestId };
  }

  it("PMO sees ADD_FINANCE_MEMBER once a manufacturer is assigned and no PO exists yet", async () => {
    const { pmo, project, protoRequestId } = await setUpAwaitingPoNoFinance();

    const tasks = await pmo.get("/me/tasks");

    expect(
      tasks.body.some(
        (t: { type: string; projectId?: string; protoRequestId?: string }) =>
          t.type === "ADD_FINANCE_MEMBER" && t.projectId === project.id && t.protoRequestId === protoRequestId,
      ),
    ).toBe(true);
  });

  it("clears once a FINANCE member is added, even before a PO is uploaded", async () => {
    const { pmo, project } = await setUpAwaitingPoNoFinance();
    const { id: financeId } = await createTestUser(app, "FINANCE");
    await addMember(project.id, financeId);

    const tasks = await pmo.get("/me/tasks");

    expect(tasks.body.some((t: { type: string; projectId?: string }) => t.type === "ADD_FINANCE_MEMBER" && t.projectId === project.id)).toBe(
      false,
    );
  });

  it("clears once the PO is uploaded, even with no FINANCE member (ADMIN's own fallback already used)", async () => {
    const { pmo, project, protoRequestId } = await setUpAwaitingPoNoFinance();
    const { agent: admin } = await createTestUser(app, "ADMIN");
    expect(
      (await admin.post(`/proto-requests/${protoRequestId}/po`).attach("files", Buffer.from("po bytes"), "po.pdf"))
        .status,
    ).toBe(201);

    const tasks = await pmo.get("/me/tasks");

    expect(tasks.body.some((t: { type: string; projectId?: string }) => t.type === "ADD_FINANCE_MEMBER" && t.projectId === project.id)).toBe(
      false,
    );
  });

  it("never blocks removing the last FINANCE member, deactivating, or changing their role away", async () => {
    const { pmo, project } = await setUpAwaitingPoNoFinance();
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: financeId } = await createTestUser(app, "FINANCE");
    await addMember(project.id, financeId);

    expect((await pmo.post(`/projects/${project.id}/members/${financeId}/remove`).send({})).status).toBe(204);
    await addMember(project.id, financeId);
    expect((await admin.post(`/users/${financeId}/deactivate`).send({})).status).toBe(200);
    await admin.post(`/users/${financeId}/reactivate`).send({});
    expect((await admin.patch(`/users/${financeId}/role`).send({ role: "MERCHANDISER" })).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// The override mechanism itself: no-op when there's nothing to override.
// ---------------------------------------------------------------------------

describe('"Deactivate anyway" is a no-op beyond the ordinary deactivation when nothing is actually blocked', () => {
  it("force: true on a user with no responsibility conflict writes no audit row", async () => {
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: financeId } = await createTestUser(app, "FINANCE");

    const res = await admin.post(`/users/${financeId}/deactivate`).send({ force: true });

    expect(res.status).toBe(200);
    const audit = await prisma.forcedDeactivation.findFirst({ where: { userId: financeId } });
    expect(audit).toBeNull();
  });
});
