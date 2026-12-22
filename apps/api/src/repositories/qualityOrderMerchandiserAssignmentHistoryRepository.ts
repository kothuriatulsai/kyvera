import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";

// ADR 0020 point 4: append-only, paired with QualityOrder's own
// assignedMerchandiserId/AssignedAt/ById current-state columns - one row
// per explicit PMO reassign-merchandiser call (the initial seed from
// ProtoWork at creation is not logged here).
export function create(data: Prisma.QualityOrderMerchandiserAssignmentHistoryCreateInput, db: Db = prisma) {
  return db.qualityOrderMerchandiserAssignmentHistory.create({ data });
}
