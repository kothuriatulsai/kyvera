import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";

// Master data (ADR 0015) - PMO/ADMIN only, no visibility-module involvement
// (it isn't Project-scoped at all).

export function findMany(where: Prisma.ManufacturerMasterWhereInput = {}, db: Db = prisma) {
  return db.manufacturerMaster.findMany({ where, orderBy: { name: "asc" } });
}

export function findById(id: string, db: Db = prisma) {
  return db.manufacturerMaster.findUnique({ where: { id } });
}

export function create(data: Prisma.ManufacturerMasterCreateInput, db: Db = prisma) {
  return db.manufacturerMaster.create({ data });
}

export function update(id: string, data: Prisma.ManufacturerMasterUpdateInput, db: Db = prisma) {
  return db.manufacturerMaster.update({ where: { id }, data });
}

export function setActive(id: string, isActive: boolean, db: Db = prisma) {
  return db.manufacturerMaster.update({ where: { id }, data: { isActive } });
}

// ADR 0018 (N5, #37): the proactive, friendly check ahead of the unique
// index's own (backstop) enforcement - names the colliding row so the
// service can say which manufacturer already has this name/email.
// `excludeId` leaves the row being updated out of its own collision check.
export function findByNameKey(nameKey: string, excludeId?: string, db: Db = prisma) {
  return db.manufacturerMaster.findFirst({
    where: { nameKey, ...(excludeId ? { id: { not: excludeId } } : {}) },
  });
}

export function findByContactEmailKey(contactEmailKey: string, excludeId?: string, db: Db = prisma) {
  return db.manufacturerMaster.findFirst({
    where: { contactEmailKey, ...(excludeId ? { id: { not: excludeId } } : {}) },
  });
}

// ADR 0018 (N6, #38): hard delete, allowed only once the service has
// confirmed zero ProtoRequest rows reference it.
export function remove(id: string, db: Db = prisma) {
  return db.manufacturerMaster.delete({ where: { id } });
}
