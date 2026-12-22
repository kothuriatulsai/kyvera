import type { Request, Response } from "express";
import { requireActor } from "../middleware/authenticate";
import * as qaResourceService from "../services/qaResourceService";
import { asyncHandler } from "./asyncHandler";
import { optionalString, requireString } from "./requestParsing";

function createInputFrom(body: Record<string, unknown>) {
  return {
    name: requireString(body, "name"),
    contactName: optionalString(body, "contactName"),
    contactEmail: optionalString(body, "contactEmail"),
    contactPhone: optionalString(body, "contactPhone"),
  };
}

function updateInputFrom(body: Record<string, unknown>) {
  return {
    name: body.name === undefined ? undefined : requireString(body, "name"),
    contactName: optionalString(body, "contactName"),
    contactEmail: optionalString(body, "contactEmail"),
    contactPhone: optionalString(body, "contactPhone"),
  };
}

export const listQaResources = asyncHandler(async (req: Request, res: Response) => {
  const includeInactive = req.query.includeInactive === "true";
  res.json(await qaResourceService.listQaResources(includeInactive));
});

// ADR 0020 point 1: also reachable by MERCHANDISER - the route itself gates
// who may call this, this handler is shared.
export const listQaResourceCandidates = asyncHandler(async (req: Request, res: Response) => {
  const includeInactive = req.query.includeInactive === "true";
  res.json(await qaResourceService.listQaResourceCandidates(includeInactive));
});

export const createQaResource = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const qaResource = await qaResourceService.createQaResource(
    actor.id,
    createInputFrom(req.body as Record<string, unknown>),
  );
  res.status(201).json(qaResource);
});

export const updateQaResource = asyncHandler(async (req: Request, res: Response) => {
  const qaResource = await qaResourceService.updateQaResource(
    req.params.id,
    updateInputFrom(req.body as Record<string, unknown>),
  );
  res.json(qaResource);
});

export const deactivateQaResource = asyncHandler(async (req: Request, res: Response) => {
  res.json(await qaResourceService.deactivateQaResource(req.params.id));
});

export const reactivateQaResource = asyncHandler(async (req: Request, res: Response) => {
  res.json(await qaResourceService.reactivateQaResource(req.params.id));
});

export const deleteQaResource = asyncHandler(async (req: Request, res: Response) => {
  await qaResourceService.deleteQaResource(req.params.id);
  res.status(204).send();
});
