import { Router } from "express";
import * as shippingController from "../controllers/shippingController";
import { requireRole } from "../middleware/requireRole";
import { uuidParam } from "../middleware/uuidParam";

// Stage 6's final output (ADR 0020) - auto-created, no standalone create
// endpoint. Reads: layer A only, through its own Quality Order. Writes:
// the assigned Merchandiser only (read through the Quality Order's own
// assignedMerchandiserId - Shipping has no ownership column of its own),
// no ADMIN carve-in, same reasoning as every other Merchandiser-ownership
// gate in this domain.
export const shippingRoutes = Router();

shippingRoutes.param("id", uuidParam);

shippingRoutes.get("/:id", shippingController.getShipping);

shippingRoutes.post(
  "/:id/complete",
  requireRole("MERCHANDISER"),
  shippingController.completeShipping,
);
