import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";

// ADR 0018 (D1): append-only, paired with Project's own current-state cancel
// columns - see the schema comment on ProjectStatusHistory.
export function create(data: Prisma.ProjectStatusHistoryCreateInput, db: Db = prisma) {
  return db.projectStatusHistory.create({ data });
}
