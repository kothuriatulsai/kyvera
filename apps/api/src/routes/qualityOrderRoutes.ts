import { Router } from "express";
import * as qualityOrderController from "../controllers/qualityOrderController";
import { attachmentUpload } from "../middleware/attachmentUpload";
import { requireRole } from "../middleware/requireRole";
import { uuidParam } from "../middleware/uuidParam";

// SOP domain, Stage 6 (ADR 0006 point 8 / ADR 0020). Reads: layer A only,
// no stage-level restriction of its own (ADR 0013/0015's precedent). Writes:
// role-gated. ADMIN is not a carve-in on the four Merchandiser-ownership
// gates (`qa-resource`/`inspection-result`/`submit`/`updates`) - mirrors
// protoWorkRoutes' own three, revised 2026-11-10 (ADR 0015 point 10) - nor
// on `decision` (ADR 0009's reasoning: genuine dual sign-off). `reassign-
// merchandiser` is PMO's own single-party operational action and does
// carve ADMIN in, same as ProtoWork's own assign/reassign.
export const qualityOrderRoutes = Router();

qualityOrderRoutes.param("id", uuidParam);

qualityOrderRoutes.get("/", qualityOrderController.listQualityOrders);
qualityOrderRoutes.get("/:id", qualityOrderController.getQualityOrder);

// Step 25.
qualityOrderRoutes.post(
  "/:id/qa-resource",
  requireRole("MERCHANDISER"),
  qualityOrderController.assignQaResource,
);

// Step 26. Multipart - inspection report file(s), zero or more.
qualityOrderRoutes.post(
  "/:id/inspection-result",
  requireRole("MERCHANDISER"),
  attachmentUpload,
  qualityOrderController.enterInspectionResult,
);

// Step 27.
qualityOrderRoutes.post(
  "/:id/submit",
  requireRole("MERCHANDISER"),
  qualityOrderController.submitQualityOrder,
);

// §13's dual sign-off - exactly PRODUCT_DESIGNER or PMO, no ADMIN
// carve-out (ADR 0009).
qualityOrderRoutes.post(
  "/:id/decision",
  requireRole("PRODUCT_DESIGNER", "PMO"),
  qualityOrderController.decide,
);

// Rework (ADR 0020 point 2b, SOP silent).
qualityOrderRoutes.post(
  "/:id/rework/reinspection-date",
  requireRole("MERCHANDISER"),
  qualityOrderController.setReworkReinspectionDate,
);

qualityOrderRoutes.post(
  "/:id/updates",
  requireRole("MERCHANDISER"),
  qualityOrderController.addUpdate,
);

// ADR 0020 point 4.
qualityOrderRoutes.post(
  "/:id/reassign-merchandiser",
  requireRole("PMO", "ADMIN"),
  qualityOrderController.reassignMerchandiser,
);
