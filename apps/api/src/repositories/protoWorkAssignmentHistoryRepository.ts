import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";

// ADR 0019 (N8): append-only, paired with ProtoWork's own
// assignedMerchandiserId/At/By current-state columns - see the schema
// comment. Written on a real assignment (ASSIGNED,
// protoWorkService.assignMerchandiser) and on a forced deactivation's reset
// back to QUEUED (UNASSIGNED, userManagementService.deactivateUser).
export function create(data: Prisma.ProtoWorkAssignmentHistoryCreateInput, db: Db = prisma) {
  return db.protoWorkAssignmentHistory.create({ data });
}
