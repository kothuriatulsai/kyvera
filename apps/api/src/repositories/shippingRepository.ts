import type { Prisma } from "@prisma/client";
import type { Db } from "./prismaClient";
import { prisma } from "./prismaClient";
import { safeUserSelect } from "./selects";

// Stage 6's final output (ADR 0020) - one row per Quality Order that
// reaches APPROVED, auto-created in the same transaction `completedAt` is
// set on it there.
const include = {
  project: { select: { id: true, code: true, name: true } },
  qualityOrder: { select: { id: true, code: true } },
  completedBy: { select: safeUserSelect },
} satisfies Prisma.ShippingInclude;

export function findById(id: string, db: Db = prisma) {
  return db.shipping.findUnique({ where: { id }, include });
}

// A narrow select for layer A's visibility pre-check (ADR 0013), reached
// through the owning Quality Order's own projectId/assignedMerchandiserId -
// Shipping has no ownership column of its own (ADR 0020).
export function findScopeById(id: string, db: Db = prisma) {
  return db.shipping.findUnique({
    where: { id },
    select: {
      qualityOrderId: true,
      completedAt: true,
      qualityOrder: { select: { projectId: true, assignedMerchandiserId: true } },
    },
  });
}

// Created in the same transaction as QualityOrder.completedAt being set
// (qualityOrderRepository.markApproved).
export function create(data: Prisma.ShippingCreateInput, tx: Prisma.TransactionClient) {
  return tx.shipping.create({ data, include });
}

// Locks the row for the life of the enclosing transaction - same raw-query
// pattern as every other *.lockById in this codebase.
export async function lockById(id: string, tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM shipping WHERE id = ${id} FOR UPDATE`;
  return tx.shipping.findUnique({ where: { id } });
}

// Step 29: all three fields, in one call.
export function complete(
  id: string,
  data: { courier: string; trackingNumber: string; expectedDeliveryDate: Date; completedById: string },
  db: Db = prisma,
) {
  return db.shipping.update({
    where: { id },
    data: {
      courier: data.courier,
      trackingNumber: data.trackingNumber,
      expectedDeliveryDate: data.expectedDeliveryDate,
      completedAt: new Date(),
      completedBy: { connect: { id: data.completedById } },
    },
    include,
  });
}
