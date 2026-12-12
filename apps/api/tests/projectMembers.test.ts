import { afterAll, describe, expect, it } from "vitest";
import type { UserRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/repositories/prismaClient";
import { cleanupTestUsers, createTestUser } from "./helpers/auth";

const app = createApp();

const createdProjectIds: string[] = [];

afterAll(async () => {
  await prisma.projectMemberHistory.deleteMany({ where: { projectId: { in: createdProjectIds } } });
  await prisma.projectMember.deleteMany({ where: { projectId: { in: createdProjectIds } } });
  await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } });
  await cleanupTestUsers();
  await prisma.$disconnect();
});

type Agent = Awaited<ReturnType<typeof createTestUser>>["agent"];

async function createProject(agent: Agent) {
  const res = await agent.post("/projects").send({ name: "Membership Host Project", productName: "Widget" });
  createdProjectIds.push(res.body.id);
  return res.body as { id: string; code: string };
}

describe("GET /projects/:id/members", () => {
  it("includes the creator, added automatically", async () => {
    const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);

    const res = await pmo.get(`/projects/${project.id}/members`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ userId: pmoId, addedById: pmoId });
    expect(res.body[0].user.passwordHash).toBeUndefined();
  });

  it("404s for a non-member, non-see-all role", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { agent: designer } = await createTestUser(app, "PRODUCT_DESIGNER");

    const res = await designer.get(`/projects/${project.id}/members`);

    expect(res.status).toBe(404);
  });
});

describe("GET /projects/:id/members/candidates", () => {
  it("lists active, non-see-all users not already a member", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { id: alreadyMemberId } = await createTestUser(app, "ENGINEERING");
    await pmo.post(`/projects/${project.id}/members`).send({ userId: alreadyMemberId });
    const { id: inactiveId } = await createTestUser(app, "FINANCE");
    await prisma.user.update({ where: { id: inactiveId }, data: { isActive: false } });
    const { id: managementId } = await createTestUser(app, "MANAGEMENT");
    // ADR 0017: PMO is no longer see-all, so a second PMO is now a real
    // candidate, not excluded alongside ADMIN/MANAGEMENT.
    const { id: secondPmoId } = await createTestUser(app, "PMO");

    const res = await pmo.get(`/projects/${project.id}/members/candidates`);

    expect(res.status).toBe(200);
    const ids = res.body.map((u: { id: string }) => u.id);
    expect(ids).toContain(designerId);
    expect(ids).toContain(secondPmoId);
    expect(ids).not.toContain(alreadyMemberId);
    expect(ids).not.toContain(inactiveId);
    expect(ids).not.toContain(managementId);
  });

  // ADR 0017: the candidates endpoint's own role gate (PMO/ADMIN) is
  // unaffected, but PMO now also needs to be a member of this specific
  // Project to use it - same as every other visibility.ts-gated action.
  it("404s for a PMO who isn't a member of this Project", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { agent: otherPmo } = await createTestUser(app, "PMO");

    const res = await otherPmo.get(`/projects/${project.id}/members/candidates`);

    expect(res.status).toBe(404);
  });

  it.each(["FINANCE", "PRODUCT_DESIGNER", "ENGINEERING", "MANAGEMENT", "MERCHANDISER"] as UserRole[])(
    "forbids %s",
    async (role) => {
      const { agent: pmo } = await createTestUser(app, "PMO");
      const project = await createProject(pmo);
      const { agent } = await createTestUser(app, role);

      const res = await agent.get(`/projects/${project.id}/members/candidates`);

      expect(res.status).toBe(403);
    },
  );
});

describe("POST /projects/:id/members", () => {
  it("adds an active, non-see-all user and records an ADDED history entry", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");

    const res = await pmo.post(`/projects/${project.id}/members`).send({ userId: designerId });

    expect(res.status).toBe(201);
    expect(res.body.userId).toBe(designerId);

    const history = await prisma.projectMemberHistory.findMany({
      where: { projectId: project.id, userId: designerId },
    });
    expect(history).toHaveLength(1);
    expect(history[0].action).toBe("ADDED");

    // ADR 0014: the added user is notified, naming the Project they can now open.
    const notifications = await prisma.notification.findMany({ where: { recipientId: designerId } });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].type).toBe("PROJECT_MEMBER_ADDED");
    expect(notifications[0].link).toBe(`/projects/${project.id}`);
  });

  it("allows ADMIN too", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");

    const res = await admin.post(`/projects/${project.id}/members`).send({ userId: designerId });

    expect(res.status).toBe(201);
  });

  it.each(["FINANCE", "PRODUCT_DESIGNER", "ENGINEERING", "MANAGEMENT", "MERCHANDISER"] as UserRole[])(
    "forbids %s from adding a member",
    async (role) => {
      const { agent: pmo } = await createTestUser(app, "PMO");
      const project = await createProject(pmo);
      const { agent } = await createTestUser(app, role);
      const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");

      const res = await agent.post(`/projects/${project.id}/members`).send({ userId: designerId });

      expect(res.status).toBe(403);
    },
  );

  it("rejects an inactive user", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    await prisma.user.update({ where: { id: designerId }, data: { isActive: false } });

    const res = await pmo.post(`/projects/${project.id}/members`).send({ userId: designerId });

    expect(res.status).toBe(400);
  });

  it.each(["ADMIN", "MANAGEMENT"] as UserRole[])(
    "rejects %s - already sees every Project",
    async (role) => {
      const { agent: pmo } = await createTestUser(app, "PMO");
      const project = await createProject(pmo);
      const { id: seeAllUserId } = await createTestUser(app, role);

      const res = await pmo.post(`/projects/${project.id}/members`).send({ userId: seeAllUserId });

      expect(res.status).toBe(400);
    },
  );

  // ADR 0017: PMO is no longer see-all, so a second PMO is now a real
  // membership grant, not a no-op roster entry - any PMO/ADMIN member may
  // add another.
  it("accepts a second PMO as a member", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { id: secondPmoId } = await createTestUser(app, "PMO");

    const res = await pmo.post(`/projects/${project.id}/members`).send({ userId: secondPmoId });

    expect(res.status).toBe(201);
  });

  it("rejects adding the same user twice", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    await pmo.post(`/projects/${project.id}/members`).send({ userId: designerId });

    const res = await pmo.post(`/projects/${project.id}/members`).send({ userId: designerId });

    expect(res.status).toBe(409);
  });

  it("404s a nonexistent Project even for a see-all actor (PMO)", async () => {
    // A see-all role's visibility check returns before any membership
    // lookup, so it never gets the "no rows means no such project either"
    // existence check a non-see-all role's does for free - this is
    // `assertProjectVisible`'s own explicit existence check instead.
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");

    const res = await pmo
      .post("/projects/00000000-0000-0000-0000-000000000000/members")
      .send({ userId: designerId });

    expect(res.status).toBe(404);
  });
});

describe("POST /projects/:id/members/:userId/remove", () => {
  it("removes a member and records a REMOVED history entry", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    await pmo.post(`/projects/${project.id}/members`).send({ userId: designerId });

    const res = await pmo.post(`/projects/${project.id}/members/${designerId}/remove`);

    expect(res.status).toBe(204);
    const row = await prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: project.id, userId: designerId } },
    });
    expect(row).toBeNull();
    const history = await prisma.projectMemberHistory.findMany({
      where: { projectId: project.id, userId: designerId },
      orderBy: { at: "asc" },
    });
    expect(history.map((h) => h.action)).toEqual(["ADDED", "REMOVED"]);

    // ADR 0014: the removed user is notified, but with no link into the
    // Project - ADR 0013 would 404 it the instant they tried.
    const notifications = await prisma.notification.findMany({
      where: { recipientId: designerId, type: "PROJECT_MEMBER_REMOVED" },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].link).toBe("/");
    expect(notifications[0].message).toContain(project.code);
  });

  it("404s removing someone who isn't a member", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");

    const res = await pmo.post(`/projects/${project.id}/members/${designerId}/remove`);

    expect(res.status).toBe(404);
  });

  it.each(["FINANCE", "PRODUCT_DESIGNER", "ENGINEERING", "MANAGEMENT", "MERCHANDISER"] as UserRole[])(
    "forbids %s from removing a member",
    async (role) => {
      const { agent: pmo } = await createTestUser(app, "PMO");
      const project = await createProject(pmo);
      const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
      await pmo.post(`/projects/${project.id}/members`).send({ userId: designerId });
      const { agent } = await createTestUser(app, role);

      const res = await agent.post(`/projects/${project.id}/members/${designerId}/remove`);

      expect(res.status).toBe(403);
    },
  );

  it("losing membership 404s the Project for that user immediately", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const project = await createProject(pmo);
    const { agent: designer, id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    await pmo.post(`/projects/${project.id}/members`).send({ userId: designerId });
    expect((await designer.get(`/projects/${project.id}`)).status).toBe(200);

    await pmo.post(`/projects/${project.id}/members/${designerId}/remove`);

    expect((await designer.get(`/projects/${project.id}`)).status).toBe(404);
  });

  // ADR 0017: the last active PMO member of a Project can't be removed from
  // it - the system-wide deactivate/role-change version of this rule is N8's
  // (#40), not this one.
  describe("ADR 0017: the last active PMO can't be removed", () => {
    it("blocks the sole PMO from removing themselves", async () => {
      const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
      const project = await createProject(pmo);

      const res = await pmo.post(`/projects/${project.id}/members/${pmoId}/remove`);

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/only active PMO/i);
    });

    it("blocks an ADMIN from removing the sole PMO too - no exemption", async () => {
      const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
      const project = await createProject(pmo);
      const { agent: admin } = await createTestUser(app, "ADMIN");

      const res = await admin.post(`/projects/${project.id}/members/${pmoId}/remove`);

      expect(res.status).toBe(409);
    });

    it("allows removing a second PMO, then blocks removing the one left", async () => {
      const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
      const project = await createProject(pmo);
      const { id: secondPmoId } = await createTestUser(app, "PMO");
      await pmo.post(`/projects/${project.id}/members`).send({ userId: secondPmoId });

      const firstRemoval = await pmo.post(`/projects/${project.id}/members/${secondPmoId}/remove`);
      expect(firstRemoval.status).toBe(204);

      const secondRemoval = await pmo.post(`/projects/${project.id}/members/${pmoId}/remove`);
      expect(secondRemoval.status).toBe(409);
    });

    it("does not block removing a deactivated PMO - they weren't holding the count up", async () => {
      const { agent: pmo } = await createTestUser(app, "PMO");
      const project = await createProject(pmo);
      const { id: secondPmoId } = await createTestUser(app, "PMO");
      await pmo.post(`/projects/${project.id}/members`).send({ userId: secondPmoId });
      await prisma.user.update({ where: { id: secondPmoId }, data: { isActive: false } });

      const res = await pmo.post(`/projects/${project.id}/members/${secondPmoId}/remove`);

      expect(res.status).toBe(204);
    });

    it("does not block removing a non-PMO member, even if PMO coverage is otherwise thin", async () => {
      const { agent: pmo } = await createTestUser(app, "PMO");
      const project = await createProject(pmo);
      const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
      await pmo.post(`/projects/${project.id}/members`).send({ userId: designerId });

      const res = await pmo.post(`/projects/${project.id}/members/${designerId}/remove`);

      expect(res.status).toBe(204);
    });

    // Found in code review: the count check used to run on the bare `prisma`
    // client, before the later `$transaction` that deletes - two concurrent
    // removals of two *different* PMOs could both read "2 active PMOs"
    // before either DELETE committed, and both proceed, leaving zero. Fixed
    // by locking the Project row inside the same transaction as the
    // recheck, serializing the two requests. This test only reproduces the
    // race reliably if the fix is in place; without it, both removals can
    // race through concurrently and this would be flaky at best.
    it("firing two concurrent removals of two different PMOs never leaves zero active PMOs", async () => {
      const { agent: pmo, id: pmoId } = await createTestUser(app, "PMO");
      const project = await createProject(pmo);
      const { id: secondPmoId } = await createTestUser(app, "PMO");
      await pmo.post(`/projects/${project.id}/members`).send({ userId: secondPmoId });

      const [first, second] = await Promise.all([
        pmo.post(`/projects/${project.id}/members/${pmoId}/remove`),
        pmo.post(`/projects/${project.id}/members/${secondPmoId}/remove`),
      ]);

      const statuses = [first.status, second.status].sort();
      expect(statuses).toEqual([204, 409]);

      const remainingPmoIds = await prisma.projectMember.findMany({
        where: { projectId: project.id, user: { role: "PMO", isActive: true } },
        select: { userId: true },
      });
      expect(remainingPmoIds).toHaveLength(1);
    });
  });
});

describe("GET /users/:id/projects", () => {
  it("lists the Projects a user is a member of (the other direction)", async () => {
    const { agent: pmo } = await createTestUser(app, "PMO");
    const { agent: admin } = await createTestUser(app, "ADMIN");
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const projectA = await createProject(pmo);
    const projectB = await createProject(pmo);
    await pmo.post(`/projects/${projectA.id}/members`).send({ userId: designerId });

    const res = await admin.get(`/users/${designerId}/projects`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].project.id).toBe(projectA.id);
    expect(res.body.some((m: { project: { id: string } }) => m.project.id === projectB.id)).toBe(false);
  });

  it("is ADMIN-only, like the rest of /users", async () => {
    const { id: designerId } = await createTestUser(app, "PRODUCT_DESIGNER");
    const { agent: pmo } = await createTestUser(app, "PMO");

    const res = await pmo.get(`/users/${designerId}/projects`);

    expect(res.status).toBe(403);
  });
});
