import { Prisma } from "@prisma/client";
import * as manufacturerRepository from "../repositories/manufacturerRepository";
import { NotFoundError, ValidationError } from "./errors";

/**
 * ADR 0015: Manufacturer master data (ADR 0006 point 7) - not a `users` row,
 * no `code` (the SOP's own §12 traceability table doesn't name one for it).
 * PMO/ADMIN-only, enforced by the route, not here - this module has no
 * visibility-module involvement at all, since it isn't Project-scoped.
 */

export interface CreateManufacturerInput {
  name: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
}

export type UpdateManufacturerInput = Partial<CreateManufacturerInput>;

function normalizeInput<T extends CreateManufacturerInput | UpdateManufacturerInput>(input: T): T {
  if ("name" in input && input.name !== undefined && input.name.trim() === "") {
    throw new ValidationError("name must be a non-empty string");
  }
  return input;
}

export async function createManufacturer(createdById: string, input: CreateManufacturerInput) {
  normalizeInput(input);
  // ADR 0018 (N5, #37): placeholder key-maintenance only, to satisfy the new
  // required column - the real normalization (shared with updateManufacturer),
  // the friendly 409 on a collision, and contactEmailKey maintenance land in
  // this PR's N5 phase, not here.
  return manufacturerRepository.create({
    name: input.name.trim(),
    nameKey: input.name.trim().toLowerCase(),
    contactName: input.contactName,
    contactEmail: input.contactEmail,
    contactPhone: input.contactPhone,
    createdBy: { connect: { id: createdById } },
  });
}

export function listManufacturers(includeInactive = false) {
  return manufacturerRepository.findMany(includeInactive ? {} : { isActive: true });
}

async function requireManufacturer(id: string) {
  const manufacturer = await manufacturerRepository.findById(id);
  if (!manufacturer) {
    throw new NotFoundError(`Manufacturer ${id} not found`);
  }
  return manufacturer;
}

export async function updateManufacturer(id: string, input: UpdateManufacturerInput) {
  normalizeInput(input);
  await requireManufacturer(id);
  try {
    return await manufacturerRepository.update(id, {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.contactName !== undefined ? { contactName: input.contactName } : {}),
      ...(input.contactEmail !== undefined ? { contactEmail: input.contactEmail } : {}),
      ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new NotFoundError(`Manufacturer ${id} not found`);
    }
    throw err;
  }
}

export async function deactivateManufacturer(id: string) {
  await requireManufacturer(id);
  return manufacturerRepository.setActive(id, false);
}

export async function reactivateManufacturer(id: string) {
  await requireManufacturer(id);
  return manufacturerRepository.setActive(id, true);
}

// Used by protoRequestService.assignManufacturer - a deactivated
// Manufacturer can't be newly assigned, same reasoning as a deactivated
// User being unaddable to a Project (ADR 0013). ValidationError (400), not
// ConflictError (409, revised 2026-11-10) - this is a bad input (a caller
// referencing an inactive id), the same classification
// `protoWorkService.assignMerchandiser` already uses for assigning an
// inactive *User* to a Proto Work ("Only an active user can be assigned");
// the two should read the same way rather than drift on a judgment call
// nobody meant to make differently.
export async function requireActiveManufacturer(id: string) {
  const manufacturer = await requireManufacturer(id);
  if (!manufacturer.isActive) {
    throw new ValidationError(`Manufacturer ${manufacturer.name} is deactivated`);
  }
  return manufacturer;
}
