import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";

// Step 21's Stage 6 analogue (ADR 0020) - same scoped-functional-table shape
// as protoWorkUpdateRepository, not the generic `comments` table ADR 0004
// deferred.
export function create(data: Prisma.QualityOrderUpdateCreateInput, db: Db = prisma) {
  return db.qualityOrderUpdate.create({ data });
}
