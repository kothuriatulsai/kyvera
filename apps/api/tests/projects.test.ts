import { afterAll, describe, expect, it } from "vitest";
import type { UserRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/repositories/prismaClient";
import { cleanupTestUsers, createTestUser } from "./helpers/auth";
import { addMember } from "./helpers/membership";

const app = createApp();

// Project.createdBy is onDelete: Restrict (ADR 0006, point 9 - deliberately
// stricter than the old module), so created Projects must be deleted before
// their creator users, or cleanupTestUsers() fails with a FK violation.
const createdProjectIds: string[] = [];

async function createProject(
  agent: Awaited<ReturnType<typeof createTestUser>>["agent"],
  body: Record<string, unknown>,
) {
  const res = await agent.post("/projects").send(body);
  if (res.status === 201) createdProjectIds.push(res.body.id);
  return res;
}

afterAll(async () => {
  // ProjectMember/ProjectMemberHistory are onDelete: Restrict too (ADR
  // 0013) - including the creator's own auto-added membership row, so this
  // runs even for a test that never calls addMember directly.
  await prisma.projectMemberHistory.deleteMany({ where: { projectId: { in: createdProjectIds } } });
  await prisma.projectMember.deleteMany({ where: { projectId: { in: createdProjectIds } } });
  await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } });
  await cleanupTestUsers();
  await prisma.$disconnect();
});

describe("POST /projects", () => {
  it("creates a Project with a generated code, owned by the authenticated actor", async () => {
    const { agent } = await createTestUser(app, "PMO");

    const res = await createProject(agent, {
      name: "Solar Lantern Proto",
      productName: "Solar Lantern",
      productCategory: "Lighting",
    });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: "Solar Lantern Proto",
      productName: "Solar Lantern",
      productCategory: "Lighting",
      phase: "PROTO",
      status: "ACTIVE",
    });
    expect(res.body.code).toMatch(/^PRJ-\d{6,}$/);
    expect(res.body.createdBy.passwordHash).toBeUndefined();
  });

  it("does not require productCategory", async () => {
    const { agent } = await createTestUser(app, "PMO");

    const res = await createProject(agent, { name: "No Category", productName: "Widget" });

    expect(res.status).toBe(201);
    expect(res.body.productCategory).toBeNull();
  });

  it.each(["name", "productName"] as const)("requires %s", async (field) => {
    const { agent } = await createTestUser(app, "PMO");
    const body: Record<string, string> = { name: "A", productName: "B" };
    delete body[field];

    const res = await createProject(agent, body);

    expect(res.status).toBe(400);
  });

  // ADR 0017: a Project should never exist coordinated by nobody - ADMIN
  // must name an initial PMO; PMO creating keeps the existing creator
  // auto-add with no picker needed.
  describe("ADR 0017: ADMIN must choose an initial PMO", () => {
    it("allows ADMIN, given an active PMO, and adds both as members", async () => {
      const { agent, id: adminId } = await createTestUser(app, "ADMIN");
      const { id: pmoId } = await createTestUser(app, "PMO");

      const res = await createProject(agent, { name: "Admin Project", productName: "Widget", pmoUserId: pmoId });

      expect(res.status).toBe(201);
      const members = await prisma.projectMember.findMany({ where: { projectId: res.body.id } });
      const memberIds = members.map((m) => m.userId);
      expect(memberIds).toContain(adminId);
      expect(memberIds).toContain(pmoId);
    });

    it("rejects ADMIN with no pmoUserId", async () => {
      const { agent } = await createTestUser(app, "ADMIN");

      const res = await createProject(agent, { name: "Admin Project", productName: "Widget" });

      expect(res.status).toBe(400);
    });

    it("rejects a pmoUserId that isn't an active PMO", async () => {
      const { agent } = await createTestUser(app, "ADMIN");
      const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");

      const res = await createProject(agent, { name: "Admin Project", productName: "Widget", pmoUserId: designerId });

      expect(res.status).toBe(400);
    });

    it("rejects a deactivated PMO's pmoUserId", async () => {
      const { agent } = await createTestUser(app, "ADMIN");
      const { id: inactivePmoId } = await createTestUser(app, "PMO");
      await prisma.user.update({ where: { id: inactivePmoId }, data: { isActive: false } });

      const res = await createProject(agent, {
        name: "Admin Project",
        productName: "Widget",
        pmoUserId: inactivePmoId,
      });

      expect(res.status).toBe(400);
    });

    it("ignores pmoUserId for a PMO creator - the existing auto-add already covers it", async () => {
      const { agent, id: pmoId } = await createTestUser(app, "PMO");
      const { id: otherPmoId } = await createTestUser(app, "PMO");

      const res = await createProject(agent, { name: "PMO Project", productName: "Widget", pmoUserId: otherPmoId });

      expect(res.status).toBe(201);
      const members = await prisma.projectMember.findMany({ where: { projectId: res.body.id } });
      const memberIds = members.map((m) => m.userId);
      expect(memberIds).toEqual([pmoId]);
    });
  });

  // Table-driven so a role added later can't accidentally gain (or a typo
  // can't accidentally lose) access to creating a Project.
  it.each([
    "FINANCE",
    "PRODUCT_DESIGNER",
    "ENGINEERING",
    "MANAGEMENT",
    "MERCHANDISER",
  ] as UserRole[])("forbids %s", async (role) => {
    const { agent } = await createTestUser(app, role);

    const res = await createProject(agent, { name: "Nope", productName: "Widget" });

    expect(res.status).toBe(403);
  });
});

describe("GET /projects and /projects/:id", () => {
  it("lists projects and reads one back, for a see-all role (ADR 0013)", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const created = await createProject(pmo, { name: "Readable Project", productName: "Widget" });

    // MANAGEMENT sees every Project regardless of membership.
    const { agent: management } = await createTestUser(app, "MANAGEMENT");

    const list = await management.get("/projects");
    expect(list.status).toBe(200);
    expect(list.body.some((p: { id: string }) => p.id === created.body.id)).toBe(true);

    const detail = await management.get(`/projects/${created.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.id).toBe(created.body.id);
  });

  it("hides a Project from a non-member, non-see-all role (ADR 0013)", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const created = await createProject(pmo, { name: "Members Only", productName: "Widget" });

    const { agent: finance } = await createTestUser(app, "FINANCE");

    const list = await finance.get("/projects");
    expect(list.status).toBe(200);
    expect(list.body.some((p: { id: string }) => p.id === created.body.id)).toBe(false);

    const detail = await finance.get(`/projects/${created.body.id}`);
    expect(detail.status).toBe(404);
  });

  it("shows a Project once its viewer is added as a member (ADR 0013)", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const created = await createProject(pmo, { name: "Now Visible", productName: "Widget" });

    const { agent: finance, id: financeId } = await createTestUser(app, "FINANCE");
    await addMember(created.body.id, financeId);

    const list = await finance.get("/projects");
    expect(list.body.some((p: { id: string }) => p.id === created.body.id)).toBe(true);

    const detail = await finance.get(`/projects/${created.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.id).toBe(created.body.id);
  });

  it("automatically adds the creator as a member", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const created = await createProject(pmo, { name: "Creator Membership", productName: "Widget" });

    const members = await pmo.get(`/projects/${created.body.id}/members`);
    expect(members.status).toBe(200);
    expect(members.body.some((m: { userId: string }) => m.userId === pmoId)).toBe(true);
  });

  it("404s an unknown (but well-formed) id", async () => {
    const { agent } = await createTestUser(app, "PMO");

    const res = await agent.get("/projects/00000000-0000-0000-0000-000000000000");

    expect(res.status).toBe(404);
  });

  it("404s a malformed id rather than erroring", async () => {
    const { agent } = await createTestUser(app, "PMO");

    const res = await agent.get("/projects/not-a-uuid");

    expect(res.status).toBe(404);
  });
});
