import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";

// Master data (ADR 0020, mirroring ManufacturerMaster/ADR 0015) - PMO/ADMIN
// only for the full surface; `findCandidates` below is also open to
// MERCHANDISER (ADR 0020 point 1).

export function findMany(where: Prisma.QaResourceMasterWhereInput = {}, db: Db = prisma) {
  return db.qaResourceMaster.findMany({ where, orderBy: { name: "asc" } });
}

export function findById(id: string, db: Db = prisma) {
  return db.qaResourceMaster.findUnique({ where: { id } });
}

export function create(data: Prisma.QaResourceMasterCreateInput, db: Db = prisma) {
  return db.qaResourceMaster.create({ data });
}

export function update(id: string, data: Prisma.QaResourceMasterUpdateInput, db: Db = prisma) {
  return db.qaResourceMaster.update({ where: { id }, data });
}

export function setActive(id: string, isActive: boolean, db: Db = prisma) {
  return db.qaResourceMaster.update({ where: { id }, data: { isActive } });
}

// The proactive, friendly check ahead of the unique index's own (backstop)
// enforcement - same shape as manufacturerRepository's own pair.
export function findByNameKey(nameKey: string, excludeId?: string, db: Db = prisma) {
  return db.qaResourceMaster.findFirst({
    where: { nameKey, ...(excludeId ? { id: { not: excludeId } } : {}) },
  });
}

export function findByContactEmailKey(contactEmailKey: string, excludeId?: string, db: Db = prisma) {
  return db.qaResourceMaster.findFirst({
    where: { contactEmailKey, ...(excludeId ? { id: { not: excludeId } } : {}) },
  });
}

// Hard delete, allowed only once the service has confirmed zero
// QualityOrder rows reference it.
export function remove(id: string, db: Db = prisma) {
  return db.qaResourceMaster.delete({ where: { id } });
}

// ADR 0020 point 1: the narrow picker list MERCHANDISER (not just PMO/ADMIN)
// may read - id/name/isActive only, same minimal shape as ADR 0013 point 6's
// members/candidates.
export function findCandidates(includeInactive = false, db: Db = prisma) {
  return db.qaResourceMaster.findMany({
    where: includeInactive ? {} : { isActive: true },
    select: { id: true, name: true, isActive: true },
    orderBy: { name: "asc" },
  });
}
