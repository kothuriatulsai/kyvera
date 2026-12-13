import { Prisma } from "@prisma/client";
import * as manufacturerRepository from "../repositories/manufacturerRepository";
import * as protoRequestRepository from "../repositories/protoRequestRepository";
import { ConflictError, NotFoundError, ValidationError } from "./errors";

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

function keyOf(value: string): string {
  return value.trim().toLowerCase();
}

// ADR 0018 (N5, #37): the proactive, friendly check - names the colliding
// row - shared by create and update. `excludeId` leaves the row being
// updated out of its own collision check.
async function assertNameAndEmailAvailable(
  nameKey: string,
  contactEmailKey: string | null,
  excludeId?: string,
) {
  const byName = await manufacturerRepository.findByNameKey(nameKey, excludeId);
  if (byName) {
    throw new ConflictError(`A manufacturer named "${byName.name}" already exists`);
  }
  if (contactEmailKey) {
    const byEmail = await manufacturerRepository.findByContactEmailKey(contactEmailKey, excludeId);
    if (byEmail) {
      throw new ConflictError(`"${byEmail.name}" already uses that contact email`);
    }
  }
}

// Backstop for the race the proactive check above can't close (two
// concurrent creates of the same name) - the DB's own unique index is what
// actually enforces this; this just converts its raw P2002 into the same
// 409 rather than a 500.
function conflictFromUniqueViolation(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    const target = Array.isArray(err.meta?.target) ? err.meta.target.join(",") : String(err.meta?.target ?? "");
    throw new ConflictError(
      target.includes("contact_email_key")
        ? "A manufacturer with that contact email already exists"
        : "A manufacturer with that name already exists",
    );
  }
  throw err;
}

// ADR 0018 (D1, N6): `canDelete` is true only if zero ProtoRequest rows
// ever reference this Manufacturer.
async function withCanDelete<T extends { id: string }>(manufacturer: T): Promise<T & { canDelete: boolean }> {
  return { ...manufacturer, canDelete: !(await protoRequestRepository.existsForManufacturer(manufacturer.id)) };
}

export async function createManufacturer(createdById: string, input: CreateManufacturerInput) {
  normalizeInput(input);
  const name = input.name.trim();
  const nameKey = keyOf(name);
  const contactEmail = input.contactEmail?.trim();
  const contactEmailKey = contactEmail ? keyOf(contactEmail) : null;

  await assertNameAndEmailAvailable(nameKey, contactEmailKey);

  try {
    const manufacturer = await manufacturerRepository.create({
      name,
      nameKey,
      contactName: input.contactName,
      contactEmail,
      contactEmailKey,
      contactPhone: input.contactPhone,
      createdBy: { connect: { id: createdById } },
    });
    return withCanDelete(manufacturer);
  } catch (err) {
    return conflictFromUniqueViolation(err);
  }
}

export async function listManufacturers(includeInactive = false) {
  const manufacturers = await manufacturerRepository.findMany(includeInactive ? {} : { isActive: true });
  return Promise.all(manufacturers.map(withCanDelete));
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
  const existing = await requireManufacturer(id);

  const name = input.name !== undefined ? input.name.trim() : existing.name;
  const nameKey = keyOf(name);
  const contactEmail = input.contactEmail !== undefined ? input.contactEmail?.trim() : existing.contactEmail ?? undefined;
  const contactEmailKey = contactEmail ? keyOf(contactEmail) : null;

  if (input.name !== undefined || input.contactEmail !== undefined) {
    await assertNameAndEmailAvailable(nameKey, contactEmailKey, id);
  }

  try {
    const updated = await manufacturerRepository.update(id, {
      ...(input.name !== undefined ? { name, nameKey } : {}),
      ...(input.contactName !== undefined ? { contactName: input.contactName } : {}),
      ...(input.contactEmail !== undefined ? { contactEmail, contactEmailKey } : {}),
      ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
    });
    return withCanDelete(updated);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new NotFoundError(`Manufacturer ${id} not found`);
    }
    return conflictFromUniqueViolation(err);
  }
}

export async function deactivateManufacturer(id: string) {
  await requireManufacturer(id);
  return withCanDelete(await manufacturerRepository.setActive(id, false));
}

export async function reactivateManufacturer(id: string) {
  await requireManufacturer(id);
  return withCanDelete(await manufacturerRepository.setActive(id, true));
}

/**
 * ADR 0018 (D1, N6): hard delete, allowed only if `canDelete` is true -
 * never used on any Proto Request, ever. The schema's own `onDelete:
 * Restrict` stays as a backstop only - see the ADR's general rule.
 */
export async function deleteManufacturer(id: string): Promise<void> {
  const manufacturer = await requireManufacturer(id);

  if (await protoRequestRepository.existsForManufacturer(id)) {
    throw new ConflictError(`${manufacturer.name} has been used on a Proto Request and cannot be deleted - deactivate instead`);
  }

  try {
    await manufacturerRepository.remove(id);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new NotFoundError(`Manufacturer ${id} not found`);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      throw new ConflictError(`${manufacturer.name} has been used on a Proto Request and cannot be deleted - deactivate instead`);
    }
    throw err;
  }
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
