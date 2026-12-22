import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { UserRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/repositories/prismaClient";
import { cleanupTestUsers, createTestUser } from "./helpers/auth";

const app = createApp();

const createdQaResourceIds: string[] = [];

afterAll(async () => {
  await prisma.qaResourceMaster.deleteMany({ where: { id: { in: createdQaResourceIds } } });
  await cleanupTestUsers();
  await prisma.$disconnect();
});

type Agent = Awaited<ReturnType<typeof createTestUser>>["agent"];

function uniqueQaResourceName() {
  return `Acme QA Labs ${randomUUID()}`;
}

async function createQaResource(agent: Agent, body: Record<string, unknown> = {}) {
  const res = await agent.post("/qa-resources").send({ name: uniqueQaResourceName(), ...body });
  if (res.status === 201) createdQaResourceIds.push(res.body.id);
  return res;
}

const NON_PMO_ADMIN: UserRole[] = ["FINANCE", "PRODUCT_DESIGNER", "ENGINEERING", "MANAGEMENT", "MERCHANDISER"];

describe("QA resource master (ADR 0020)", () => {
  it.each(["PMO", "ADMIN"] as UserRole[])("%s creates, lists, updates, deactivates and reactivates one", async (role) => {
    const { agent } = await createTestUser(app, role);

    const created = await createQaResource(agent, {
      contactName: "Jane QA",
      contactEmail: `jane-qa-${randomUUID()}@acme.test`,
    });
    expect(created.status).toBe(201);
    expect(created.body.isActive).toBe(true);
    expect(created.body.contactName).toBe("Jane QA");
    expect(created.body.canDelete).toBe(true);
    const id = created.body.id as string;

    const list = await agent.get("/qa-resources");
    expect(list.status).toBe(200);
    expect(list.body.some((r: { id: string }) => r.id === id)).toBe(true);

    const updated = await agent.patch(`/qa-resources/${id}`).send({ contactPhone: "+1-555-0199" });
    expect(updated.status).toBe(200);
    expect(updated.body.contactPhone).toBe("+1-555-0199");
    expect(updated.body.name).toBe(created.body.name);

    const deactivated = await agent.post(`/qa-resources/${id}/deactivate`);
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.isActive).toBe(false);

    const listAfterDeactivate = await agent.get("/qa-resources");
    expect(listAfterDeactivate.body.some((r: { id: string }) => r.id === id)).toBe(false);
    const listIncludingInactive = await agent.get("/qa-resources?includeInactive=true");
    expect(listIncludingInactive.body.some((r: { id: string }) => r.id === id)).toBe(true);

    const reactivated = await agent.post(`/qa-resources/${id}/reactivate`);
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.isActive).toBe(true);
  });

  it.each(NON_PMO_ADMIN)("forbids %s from the admin surface", async (role) => {
    const { agent } = await createTestUser(app, role);

    expect((await agent.get("/qa-resources")).status).toBe(403);
    expect((await createQaResource(agent)).status).toBe(403);
  });

  it("404s an unknown QA resource id", async () => {
    const { agent } = await createTestUser(app, "PMO");

    const res = await agent.patch("/qa-resources/00000000-0000-0000-0000-000000000000").send({ name: "x" });

    expect(res.status).toBe(404);
  });

  it("requires a non-empty name", async () => {
    const { agent } = await createTestUser(app, "PMO");

    const res = await createQaResource(agent, { name: "   " });

    expect(res.status).toBe(400);
  });

  it("409s a duplicate name instead of 500ing, case/whitespace-insensitive", async () => {
    const { agent } = await createTestUser(app, "PMO");
    const name = uniqueQaResourceName();
    expect((await createQaResource(agent, { name })).status).toBe(201);

    const res = await createQaResource(agent, { name: `  ${name.toUpperCase()}  ` });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already exists/);
  });

  it("409s a duplicate contact email instead of 500ing", async () => {
    const { agent } = await createTestUser(app, "PMO");
    const email = `dup-qa-${randomUUID()}@acme.test`;
    expect((await createQaResource(agent, { contactEmail: email })).status).toBe(201);

    const res = await createQaResource(agent, { contactEmail: email });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/contact email/);
  });

  it("allows any number of QA resources with no contact email at all", async () => {
    const { agent } = await createTestUser(app, "PMO");

    expect((await createQaResource(agent)).status).toBe(201);
    expect((await createQaResource(agent)).status).toBe(201);
  });

  it("hard-deletes a QA resource never used on a Quality Order", async () => {
    const { agent } = await createTestUser(app, "PMO");
    const created = await createQaResource(agent);

    const res = await agent.delete(`/qa-resources/${created.body.id}`);

    expect(res.status).toBe(204);
    expect(await prisma.qaResourceMaster.findUnique({ where: { id: created.body.id } })).toBeNull();
  });

  it("404s deleting an unknown QA resource", async () => {
    const { agent } = await createTestUser(app, "PMO");
    expect((await agent.delete(`/qa-resources/${randomUUID()}`)).status).toBe(404);
  });
});

// ADR 0020 point 1: unlike ManufacturerMaster's picker (PMO assigns the
// manufacturer, and PMO already manages /manufacturers), the QA resource
// picker is used by the assigned Merchandiser (step 25), who has no other
// reason to hold PMO/ADMIN-level master-data access - so a second, narrow
// endpoint exists specifically for them.
describe("GET /qa-resources/candidates (ADR 0020)", () => {
  it("is reachable by PMO, ADMIN and MERCHANDISER, with a minimal shape", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const created = await createQaResource(pmo);

    for (const role of ["PMO", "ADMIN", "MERCHANDISER"] as UserRole[]) {
      const { agent } = await createTestUser(app, role);
      const res = await agent.get("/qa-resources/candidates");
      expect(res.status, `${role} should reach /candidates`).toBe(200);
      const entry = res.body.find((r: { id: string }) => r.id === created.body.id);
      expect(entry, `${role} should see the created resource`).toBeTruthy();
      expect(Object.keys(entry).sort()).toEqual(["id", "isActive", "name"]);
    }
  });

  it.each(["FINANCE", "PRODUCT_DESIGNER", "ENGINEERING", "MANAGEMENT"] as UserRole[])(
    "forbids %s",
    async (role) => {
      const { agent } = await createTestUser(app, role);
      expect((await agent.get("/qa-resources/candidates")).status).toBe(403);
    },
  );

  it("excludes deactivated resources by default, includes them with includeInactive=true", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const created = await createQaResource(pmo);
    await pmo.post(`/qa-resources/${created.body.id}/deactivate`);

    const { agent: merchandiser } = await createTestUser(app, "MERCHANDISER");
    const defaultList = await merchandiser.get("/qa-resources/candidates");
    expect(defaultList.body.some((r: { id: string }) => r.id === created.body.id)).toBe(false);

    const fullList = await merchandiser.get("/qa-resources/candidates?includeInactive=true");
    expect(fullList.body.some((r: { id: string }) => r.id === created.body.id)).toBe(true);
  });
});
