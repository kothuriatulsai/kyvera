import * as shippingRepository from "../repositories/shippingRepository";
import { prisma } from "../repositories/prismaClient";
import { isPastOrPresentBusinessDate } from "./businessClock";
import * as notificationService from "./notificationService";
import type { Actor } from "./tokenService";
import * as visibility from "./visibility";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";

/**
 * ADR 0020: Shipping - Stage 6's final output, auto-created the instant its
 * Quality Order reaches APPROVED (qualityOrderService.decide). No
 * ownership column of its own - read through its own Quality Order's
 * `assignedMerchandiserId` (itself independent of ProtoWork's, see ADR
 * 0020 point 4), so reassigning a Quality Order's Merchandiser reassigns
 * its Shipping too, in one action.
 */

function assertIsAssignedMerchandiser(actor: Actor, shipping: { assignedMerchandiserId: string | null }) {
  if (
    actor.role === "MERCHANDISER" &&
    shipping.assignedMerchandiserId !== null &&
    shipping.assignedMerchandiserId !== actor.id
  ) {
    throw new ForbiddenError("Only the Merchandiser assigned to this Quality Order may do that");
  }
}

export async function getShipping(actor: Actor, id: string) {
  const scope = await shippingRepository.findScopeById(id);
  if (!scope) {
    throw new NotFoundError(`Shipping ${id} not found`);
  }
  await visibility.assertProjectVisible(actor, scope.qualityOrder.projectId);

  const shipping = await shippingRepository.findById(id);
  if (!shipping) {
    throw new NotFoundError(`Shipping ${id} not found`);
  }
  return shipping;
}

export interface CompleteShippingInput {
  courier: string;
  trackingNumber: string;
  expectedDeliveryDate: Date;
}

// Step 29: all three fields, in one call - "completed" means exactly this
// data-entry step (ADR 0020 point 7), not that the sample has been
// received; Slice D's Stage 7 (Sample Review) is where that's modeled.
export async function completeShipping(actor: Actor, shippingId: string, input: CompleteShippingInput) {
  const scope = await shippingRepository.findScopeById(shippingId);
  if (!scope) {
    throw new NotFoundError(`Shipping ${shippingId} not found`);
  }
  await visibility.assertProjectVisible(actor, scope.qualityOrder.projectId);
  await visibility.assertProjectActive(scope.qualityOrder.projectId);

  // U4 (ADR 0015): the one check that actually matters.
  if (isPastOrPresentBusinessDate(input.expectedDeliveryDate)) {
    throw new ValidationError("expectedDeliveryDate must be a future date");
  }

  const courier = input.courier.trim();
  const trackingNumber = input.trackingNumber.trim();
  if (courier === "") {
    throw new ValidationError("courier is required and must be a non-empty string");
  }
  if (trackingNumber === "") {
    throw new ValidationError("trackingNumber is required and must be a non-empty string");
  }

  return prisma.$transaction(async (tx) => {
    const shipping = await shippingRepository.lockById(shippingId, tx);
    if (!shipping) {
      throw new NotFoundError(`Shipping ${shippingId} not found`);
    }
    assertIsAssignedMerchandiser(actor, { assignedMerchandiserId: scope.qualityOrder.assignedMerchandiserId });
    if (shipping.completedAt) {
      throw new ConflictError(`Shipping ${shipping.code} is already completed`);
    }

    await shippingRepository.complete(
      shippingId,
      { courier, trackingNumber, expectedDeliveryDate: input.expectedDeliveryDate, completedById: actor.id },
      tx,
    );

    await notificationService.notifyShippingCompleted(tx, actor, shippingId, shipping.code, scope.qualityOrder.projectId);

    return shippingRepository.findById(shippingId, tx);
  });
}
