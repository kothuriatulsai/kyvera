import { Router } from "express";
import * as qaResourceController from "../controllers/qaResourceController";
import { requireRole } from "../middleware/requireRole";
import { uuidParam } from "../middleware/uuidParam";

// QA resource master data (ADR 0006 point 7, extended by ADR 0020). The full
// admin surface (list/create/update/deactivate/reactivate/delete) is
// PMO/ADMIN only, same framing as `/manufacturers` - narrow operational
// master data, not general reference data.
export const qaResourceRoutes = Router();

qaResourceRoutes.param("id", uuidParam);

// ADR 0020 point 1: the narrow, minimal-shape picker MERCHANDISER also
// needs - the assigner here (step 25) is the assigned Merchandiser, not
// PMO, unlike ManufacturerMaster's own picker (PMO assigns the
// manufacturer, and PMO already manages /manufacturers). Registered before
// the blanket PMO/ADMIN gate below so it isn't caught by it.
qaResourceRoutes.get(
  "/candidates",
  requireRole("PMO", "ADMIN", "MERCHANDISER"),
  qaResourceController.listQaResourceCandidates,
);

qaResourceRoutes.use(requireRole("PMO", "ADMIN"));

qaResourceRoutes.get("/", qaResourceController.listQaResources);
qaResourceRoutes.post("/", qaResourceController.createQaResource);
qaResourceRoutes.patch("/:id", qaResourceController.updateQaResource);
qaResourceRoutes.post("/:id/deactivate", qaResourceController.deactivateQaResource);
qaResourceRoutes.post("/:id/reactivate", qaResourceController.reactivateQaResource);
// ADR 0020: hard delete, allowed only if never used on a Quality Order -
// same PMO/ADMIN gate as everything else on this router.
qaResourceRoutes.delete("/:id", qaResourceController.deleteQaResource);
