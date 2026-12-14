import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";

// ADR 0019 (N8): the audit record for "Deactivate anyway" - written once,
// in the same transaction as the override itself, only when `force: true`
// actually overrode a real block (never on an ordinary, non-conflicting
// deactivation).
export function create(data: Prisma.ForcedDeactivationCreateInput, db: Db = prisma) {
  return db.forcedDeactivation.create({ data });
}
