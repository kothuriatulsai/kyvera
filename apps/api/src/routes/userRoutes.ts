import { Router } from "express";
import * as userController from "../controllers/userController";
import { requireRole } from "../middleware/requireRole";
import { uuidParam } from "../middleware/uuidParam";

// Admin-only user management (ADR 0010/0011). Unlike the other SOP routers,
// every route here - reads included - is gated: there's no "any authenticated
// user may read" case for the user list.
export const userRoutes = Router();

userRoutes.param("id", uuidParam);
userRoutes.use(requireRole("ADMIN"));

userRoutes.get("/", userController.listUsers);
userRoutes.post("/", userController.createUser);
userRoutes.patch("/:id/role", userController.changeRole);
userRoutes.post("/:id/deactivate", userController.deactivateUser);
userRoutes.post("/:id/reactivate", userController.reactivateUser);
userRoutes.post("/:id/reset-password", userController.resetPassword);
// ADR 0018 (D1, N4).
userRoutes.delete("/:id", userController.deleteUser);

// ADR 0013's "other direction" of Project membership - the Users page shows
// each user's Projects the same way a Project's detail page shows its Team.
userRoutes.get("/:id/projects", userController.listProjectsForUser);
