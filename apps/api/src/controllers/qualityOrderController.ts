import type { Request, Response } from "express";
import { ApprovalDecision, QaInspectionResult } from "@prisma/client";
import { requireActor } from "../middleware/authenticate";
import * as qualityOrderService from "../services/qualityOrderService";
import { asyncHandler } from "./asyncHandler";
import { optionalString, requireDate, requireString } from "./requestParsing";
import { ValidationError } from "../services/errors";

function filesFromRequest(req: Request): qualityOrderService.UploadedFile[] {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  return files.map((file) => ({
    buffer: file.buffer,
    originalName: file.originalname,
    mimeType: file.mimetype,
    sizeBytes: file.size,
  }));
}

export const listQualityOrders = asyncHandler(async (req: Request, res: Response) => {
  const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
  res.json(await qualityOrderService.listQualityOrders(requireActor(req), projectId));
});

export const getQualityOrder = asyncHandler(async (req: Request, res: Response) => {
  res.json(await qualityOrderService.getQualityOrder(requireActor(req), req.params.id));
});

// Step 25.
export const assignQaResource = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const body = req.body as Record<string, unknown>;
  const qualityOrder = await qualityOrderService.assignQaResource(actor, req.params.id, {
    qaResourceId: requireString(body, "qaResourceId"),
  });
  res.status(201).json(qualityOrder);
});

// Step 26.
export const enterInspectionResult = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const body = req.body as Record<string, unknown>;

  const outcome = requireString(body, "outcome");
  if (!Object.values(QaInspectionResult).includes(outcome as QaInspectionResult)) {
    throw new ValidationError(`outcome must be one of ${Object.values(QaInspectionResult).join(", ")}`);
  }

  const qualityOrder = await qualityOrderService.enterInspectionResult(actor, req.params.id, {
    outcome: outcome as QaInspectionResult,
    notes: optionalString(body, "notes"),
    files: filesFromRequest(req),
  });
  res.status(201).json(qualityOrder);
});

// Step 27.
export const submitQualityOrder = asyncHandler(async (req: Request, res: Response) => {
  const qualityOrder = await qualityOrderService.submitQualityOrder(requireActor(req), req.params.id);
  res.status(201).json(qualityOrder);
});

// §13's dual sign-off.
export const decide = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const body = req.body as Record<string, unknown>;

  const decision = requireString(body, "decision");
  if (!Object.values(ApprovalDecision).includes(decision as ApprovalDecision)) {
    throw new ValidationError(`decision must be one of ${Object.values(ApprovalDecision).join(", ")}`);
  }

  const qualityOrder = await qualityOrderService.decide(actor, req.params.id, {
    decision: decision as ApprovalDecision,
    notes: optionalString(body, "notes"),
  });
  res.status(201).json(qualityOrder);
});

export const setReworkReinspectionDate = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const body = req.body as Record<string, unknown>;
  const qualityOrder = await qualityOrderService.setReworkReinspectionDate(actor, req.params.id, {
    reinspectionDate: requireDate(body, "reinspectionDate"),
  });
  res.status(201).json(qualityOrder);
});

export const addUpdate = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const body = req.body as Record<string, unknown>;
  const qualityOrder = await qualityOrderService.addUpdate(actor, req.params.id, {
    body: requireString(body, "body"),
  });
  res.status(201).json(qualityOrder);
});

export const reassignMerchandiser = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const body = req.body as Record<string, unknown>;
  const qualityOrder = await qualityOrderService.reassignMerchandiser(actor, req.params.id, {
    merchandiserId: requireString(body, "merchandiserId"),
  });
  res.status(201).json(qualityOrder);
});
