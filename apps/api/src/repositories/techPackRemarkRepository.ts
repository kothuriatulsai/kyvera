import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";
import { safeUserSelect } from "./selects";

const include = {
  author: { select: safeUserSelect },
  deletedBy: { select: safeUserSelect },
} satisfies Prisma.TechPackRemarkInclude;

// Oldest first - a review thread reads top-to-bottom, like a chat log.
export function findByVersion(techPackVersionId: string, db: Db = prisma) {
  return db.techPackRemark.findMany({
    where: { techPackVersionId },
    include,
    orderBy: { createdAt: "asc" },
  });
}

export function findById(id: string, db: Db = prisma) {
  return db.techPackRemark.findUnique({ where: { id }, include });
}

export function create(data: Prisma.TechPackRemarkCreateInput, db: Db = prisma) {
  return db.techPackRemark.create({ data, include });
}

// ADR 0018 (D1): soft-delete - the row, author and timestamp stay; `body`
// is cleared here rather than kept hidden, since deleting is meant to
// actually remove the content, not just hide it from rendering. The web
// app renders its own "Remark deleted by X at Y" placeholder from
// `deletedAt`/`deletedBy`, not from `body`.
export function softDelete(id: string, deletedById: string, db: Db = prisma) {
  return db.techPackRemark.update({
    where: { id },
    data: { body: "", deletedAt: new Date(), deletedBy: { connect: { id: deletedById } } },
    include,
  });
}
