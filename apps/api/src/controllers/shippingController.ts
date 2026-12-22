import type { Request, Response } from "express";
import { requireActor } from "../middleware/authenticate";
import * as shippingService from "../services/shippingService";
import { asyncHandler } from "./asyncHandler";
import { requireDate, requireString } from "./requestParsing";

export const getShipping = asyncHandler(async (req: Request, res: Response) => {
  res.json(await shippingService.getShipping(requireActor(req), req.params.id));
});

// Step 29.
export const completeShipping = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const body = req.body as Record<string, unknown>;
  const shipping = await shippingService.completeShipping(actor, req.params.id, {
    courier: requireString(body, "courier"),
    trackingNumber: requireString(body, "trackingNumber"),
    expectedDeliveryDate: requireDate(body, "expectedDeliveryDate"),
  });
  res.status(201).json(shipping);
});
