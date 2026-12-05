import { Router } from "express";
import * as protoWorkController from "../controllers/protoWorkController";
import { requireRole } from "../middleware/requireRole";
import { uuidParam } from "../middleware/uuidParam";

// SOP domain, Stage 5 (ADR 0006 point 8, ADR 0015). Reads: layer A only, no
// stage-level restriction of its own - same precedent ADR 0013 already set
// for ProtoRequest. Writes: role-gated. ADMIN is a carve-in on `assign`
// (a single-party PMO action, same category as every other ADR 0015 gate)
// but, revised 2026-11-10, deliberately NOT on the three Merchandiser-
// ownership gates below (`delivery-confirmations`/`updates`/`complete`) -
// see protoWorkService.assertIsAssignedMerchandiser's doc comment.
export const protoWorkRoutes = Router();

protoWorkRoutes.param("id", uuidParam);

protoWorkRoutes.get("/", protoWorkController.listProtoWork);
protoWorkRoutes.get("/:id", protoWorkController.getProtoWork);

// Step 20: PMO assigns from the Work Queue.
protoWorkRoutes.post(
  "/:id/assign",
  requireRole("PMO", "ADMIN"),
  protoWorkController.assignMerchandiser,
);

// Step 22: the periodic delivery-date reconfirmation the SOP asks the
// system to prompt for. No ADMIN carve-in (revised 2026-11-10) - this is
// the assigned Merchandiser's own job, not a generic operational action; if
// they're unavailable, PMO reassigns rather than an admin standing in.
protoWorkRoutes.post(
  "/:id/delivery-confirmations",
  requireRole("MERCHANDISER"),
  protoWorkController.addDeliveryConfirmation,
);

// Step 21: the "remarks/chat updates" thread, open to every Stage 5 process
// owner the SOP's role table names (PMO/Merchandiser/Engineering). No ADMIN
// carve-in (revised 2026-11-10) - same reasoning as the other two
// Merchandiser-ownership gates below, even though PMO/ENGINEERING's own
// access here isn't ownership-restricted.
protoWorkRoutes.post(
  "/:id/updates",
  requireRole("PMO", "ENGINEERING", "MERCHANDISER"),
  protoWorkController.addUpdate,
);

// Step 23. No ADMIN carve-in (revised 2026-11-10) - see above.
protoWorkRoutes.post(
  "/:id/complete",
  requireRole("MERCHANDISER"),
  protoWorkController.completeProtoWork,
);
