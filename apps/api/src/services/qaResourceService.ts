import { Prisma } from "@prisma/client";
import * as qaResourceRepository from "../repositories/qaResourceRepository";
import * as qualityOrderRepository from "../repositories/qualityOrderRepository";
import { ConflictError, NotFoundError, ValidationError } from "./errors";

/**
 * ADR 0020: QA resource master data (ADR 0006 point 7's "master data, not a
 * `users` row" framing, extended to the 3rd-party QA resource the same way
 * Slice B already applied it to the Manufacturer). Mirrors
 * manufacturerService.ts structurally - PMO/ADMIN-only, enforced by the
 * route, not here.
 */

export interface CreateQaResourceInput {
  name: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
}

export type UpdateQaResourceInput = Partial<CreateQaResourceInput>;

function normalizeInput<T extends CreateQaResourceInput | UpdateQaResourceInput>(input: T): T {
  if ("name" in input && input.name !== undefined && input.name.trim() === "") {
    throw new ValidationError("name must be a non-empty string");
  }
  return input;
}

function keyOf(value: string): string {
  return value.trim().toLowerCase();
}

async function assertNameAndEmailAvailable(
  nameKey: string,
  contactEmailKey: string | null,
  excludeId?: string,
) {
  const byName = await qaResourceRepository.findByNameKey(nameKey, excludeId);
  if (byName) {
    throw new ConflictError(`A QA resource named "${byName.name}" already exists`);
  }
  if (contactEmailKey) {
    const byEmail = await qaResourceRepository.findByContactEmailKey(contactEmailKey, excludeId);
    if (byEmail) {
      throw new ConflictError(`"${byEmail.name}" already uses that contact email`);
    }
  }
}

function conflictFromUniqueViolation(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    const target = Array.isArray(err.meta?.target) ? err.meta.target.join(",") : String(err.meta?.target ?? "");
    throw new ConflictError(
      target.includes("contact_email_key")
        ? "A QA resource with that contact email already exists"
        : "A QA resource with that name already exists",
    );
  }
  throw err;
}

// ADR 0020: `canDelete` is true only if zero QualityOrder rows ever
// reference this QA resource.
async function withCanDelete<T extends { id: string }>(qaResource: T): Promise<T & { canDelete: boolean }> {
  return { ...qaResource, canDelete: !(await qualityOrderRepository.existsForQaResource(qaResource.id)) };
}

export async function createQaResource(createdById: string, input: CreateQaResourceInput) {
  normalizeInput(input);
  const name = input.name.trim();
  const nameKey = keyOf(name);
  const contactEmail = input.contactEmail?.trim();
  const contactEmailKey = contactEmail ? keyOf(contactEmail) : null;

  await assertNameAndEmailAvailable(nameKey, contactEmailKey);

  try {
    const qaResource = await qaResourceRepository.create({
      name,
      nameKey,
      contactName: input.contactName,
      contactEmail,
      contactEmailKey,
      contactPhone: input.contactPhone,
      createdBy: { connect: { id: createdById } },
    });
    return withCanDelete(qaResource);
  } catch (err) {
    return conflictFromUniqueViolation(err);
  }
}

export async function listQaResources(includeInactive = false) {
  const qaResources = await qaResourceRepository.findMany(includeInactive ? {} : { isActive: true });
  return Promise.all(qaResources.map(withCanDelete));
}

// ADR 0020 point 1: the narrow candidate list also open to MERCHANDISER -
// no `canDelete` (that's admin-surface-only information this picker has no
// use for).
export function listQaResourceCandidates(includeInactive = false) {
  return qaResourceRepository.findCandidates(includeInactive);
}

async function requireQaResource(id: string) {
  const qaResource = await qaResourceRepository.findById(id);
  if (!qaResource) {
    throw new NotFoundError(`QA resource ${id} not found`);
  }
  return qaResource;
}

export async function updateQaResource(id: string, input: UpdateQaResourceInput) {
  normalizeInput(input);
  const existing = await requireQaResource(id);

  const name = input.name !== undefined ? input.name.trim() : existing.name;
  const nameKey = keyOf(name);
  const contactEmail = input.contactEmail !== undefined ? input.contactEmail?.trim() : existing.contactEmail ?? undefined;
  const contactEmailKey = contactEmail ? keyOf(contactEmail) : null;

  if (input.name !== undefined || input.contactEmail !== undefined) {
    await assertNameAndEmailAvailable(nameKey, contactEmailKey, id);
  }

  try {
    const updated = await qaResourceRepository.update(id, {
      ...(input.name !== undefined ? { name, nameKey } : {}),
      ...(input.contactName !== undefined ? { contactName: input.contactName } : {}),
      ...(input.contactEmail !== undefined ? { contactEmail, contactEmailKey } : {}),
      ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
    });
    return withCanDelete(updated);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new NotFoundError(`QA resource ${id} not found`);
    }
    return conflictFromUniqueViolation(err);
  }
}

export async function deactivateQaResource(id: string) {
  await requireQaResource(id);
  return withCanDelete(await qaResourceRepository.setActive(id, false));
}

export async function reactivateQaResource(id: string) {
  await requireQaResource(id);
  return withCanDelete(await qaResourceRepository.setActive(id, true));
}

/** ADR 0020: hard delete, allowed only if `canDelete` is true - never used
 * on any Quality Order, ever. The schema's own `onDelete: Restrict` stays
 * as a backstop only - see ADR 0018's general rule, reused here. */
export async function deleteQaResource(id: string): Promise<void> {
  const qaResource = await requireQaResource(id);

  if (await qualityOrderRepository.existsForQaResource(id)) {
    throw new ConflictError(`${qaResource.name} has been used on a Quality Order and cannot be deleted - deactivate instead`);
  }

  try {
    await qaResourceRepository.remove(id);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new NotFoundError(`QA resource ${id} not found`);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      throw new ConflictError(`${qaResource.name} has been used on a Quality Order and cannot be deleted - deactivate instead`);
    }
    throw err;
  }
}

// Used by qualityOrderService.assignQaResource - a deactivated QA resource
// can't be newly assigned, same reasoning as manufacturerService's own
// requireActiveManufacturer (ValidationError/400, not ConflictError/409 -
// ADR 0015's 2026-11-10 fix, matching assignMerchandiser's equivalent check
// from the start here rather than retrofitting it later).
export async function requireActiveQaResource(id: string) {
  const qaResource = await requireQaResource(id);
  if (!qaResource.isActive) {
    throw new ValidationError(`QA resource ${qaResource.name} is deactivated`);
  }
  return qaResource;
}
