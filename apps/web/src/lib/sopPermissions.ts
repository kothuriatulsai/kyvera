import type {
  Project,
  ProtoRequest,
  ProtoWork,
  TechPackDetail,
  TechPackListItem,
  TechPackVersion,
  UserRole,
} from '@kyvera/shared-types'

/**
 * Who may do what in the SOP domain (Project, TechPack, ...), one function per
 * action, mirroring the API's own role gates exactly (apps/api/src/routes/
 * *Routes.ts) so there is a single place to check instead of scattering role
 * (and, later, state) checks through components. The server enforces all of
 * this regardless - these functions decide what to *show*, the same courtesy
 * `ProductActions` already extends for the old module.
 *
 * Grows one function per screen as that screen lands.
 */
export function canCreateProject(role: UserRole): boolean {
  return role === 'PMO' || role === 'ADMIN'
}

/** ADR 0013: PMO/ADMIN manage a Project's membership. */
export function canManageMembers(role: UserRole): boolean {
  return role === 'PMO' || role === 'ADMIN'
}

/** Mirrors `visibility.ts`'s `SEE_ALL_ROLES` (API) - ADMIN/MANAGEMENT
 * already see every Project regardless of membership, so removing their
 * membership row wouldn't change anything they can see or do. "Remove" is
 * hidden for them rather than offered as a button that appears to work but
 * accomplishes nothing. ADR 0017: PMO's own entry here came back out - PMO
 * is project-scoped now, so removing one is a real visibility change (and
 * may be blocked by the last-PMO guard - see ProjectTeam's own check). */
const SEE_ALL_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGEMENT']

export function canBeRemovedFromProject(role: UserRole): boolean {
  return !SEE_ALL_ROLES.includes(role)
}

/**
 * ADR 0013: FINANCE/MERCHANDISER never browse Tech Packs directly - their
 * only lens into one is the Proto Request it produced. The server already
 * enforces this (`GET /tech-packs` comes back empty, `GET /tech-packs/:id`
 * 404s), so this is purely "don't show an empty section that implies there
 * genuinely are none, when the truth is this role just can't see them."
 */
export function canSeeTechPacksSection(role: UserRole): boolean {
  return role !== 'FINANCE' && role !== 'MERCHANDISER'
}

/**
 * PRODUCT_DESIGNER/ADMIN, and only when the Project has no non-voided
 * TechPack for its *current* phase - the exact rule
 * `techPackRepository.findActiveByProjectAndPhase` enforces server-side (a
 * Project can have a voided TechPack from an earlier phase, or one for a
 * different phase after a Proto→Bulk move, without that blocking a new one).
 */
export function canCreateTechPack(
  role: UserRole,
  project: Pick<Project, 'phase'>,
  techPacks: Pick<TechPackListItem, 'phase' | 'voidedAt'>[],
): boolean {
  if (role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN') return false
  return !techPacks.some((tp) => tp.voidedAt === null && tp.phase === project.phase)
}

type TechPackState = Pick<TechPackDetail, 'voidedAt' | 'versions' | 'hasPendingNewerVersion'>

/** TechPack-wide, not per-version - once any version is approved, the Proto
 * Request it created has already fired, so the TechPack's job is done (see
 * techPackVersionRepository.hasApprovedVersion in the API). */
function hasApprovedVersion(techPack: TechPackState): boolean {
  return techPack.versions.some((v) => v.approval?.decision === 'APPROVED')
}

/**
 * PRODUCT_DESIGNER/ADMIN, and only while the TechPack can still take a new
 * version: not voided, and not already approved. True even with zero
 * versions so far (the designer's first upload to a fresh TechPack, or to a
 * rejection's successor) - there's nothing version-specific to check yet.
 */
export function canUploadVersion(role: UserRole, techPack: TechPackState): boolean {
  if (role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN') return false
  return techPack.voidedAt === null && !hasApprovedVersion(techPack)
}

/**
 * ENGINEERING, PRODUCT_DESIGNER or ADMIN, and only while the TechPack isn't
 * voided - deliberately no "latest version" or "approved" check: a remark is
 * discussion of review history and the API allows it on any version right up
 * until the TechPack is voided (see techPackReviewService.addTechPackRemark).
 */
export function canRemark(role: UserRole, techPack: Pick<TechPackDetail, 'voidedAt'>): boolean {
  if (role !== 'ENGINEERING' && role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN') return false
  return techPack.voidedAt === null
}

/**
 * ENGINEERING only, and only on the latest version, while it has no
 * confirmation yet and the TechPack isn't voided or already approved.
 * Callers only ever call this for the latest version (the UI shows no
 * confirm action elsewhere), so there's no separate "is this the latest
 * version" check here - that's structural, not a state this function tests.
 */
export function canConfirm(
  role: UserRole,
  techPack: TechPackState,
  latestVersion: Pick<TechPackVersion, 'confirmation'>,
): boolean {
  if (role !== 'ENGINEERING') return false
  if (techPack.voidedAt !== null || hasApprovedVersion(techPack)) return false
  return latestVersion.confirmation === null
}

/**
 * MANAGEMENT only, and only once the latest version *has* a confirmation
 * (the mirror image of `canConfirm`), while the TechPack isn't voided or
 * already approved. Also false while `hasPendingNewerVersion` is set (ADR
 * 0013) - Management's own "latest" version in a shaped response is only
 * the latest *confirmed* one, and deciding it while a newer, unconfirmed
 * version actually exists would just hit the API's own 409 (no longer the
 * latest) - better to not offer the action at all and explain why instead.
 */
export function canDecide(
  role: UserRole,
  techPack: TechPackState,
  latestVersion: Pick<TechPackVersion, 'confirmation'>,
): boolean {
  if (role !== 'MANAGEMENT') return false
  if (techPack.voidedAt !== null || hasApprovedVersion(techPack) || techPack.hasPendingNewerVersion) return false
  return latestVersion.confirmation !== null
}

// ---------------------------------------------------------------------------
// Slice B: Manufacturer master, Proto Request Stage 4, Proto Work Stage 5
// (ADR 0015 in the API). Most write gates below carve ADMIN in (point 10) -
// none of this is the Engineering-confirm/Management-decide style
// adjudication ADR 0009 named. The three exceptions, revised 2026-11-10,
// are `canReconfirmDeliveryDate`/`canPostProtoWorkUpdate`/
// `canCompleteProtoWork` - see their own doc comments.
// ---------------------------------------------------------------------------

/** PMO/ADMIN only, end to end (`/manufacturers`) - ADR 0015 point 1. */
export function canManageManufacturers(role: UserRole): boolean {
  return role === 'PMO' || role === 'ADMIN'
}

type ProtoRequestStage4 = Pick<ProtoRequest, 'manufacturerId' | 'poAttachment' | 'confirmedAt'>

/** PMO/ADMIN, any time before confirmation - reassignment is allowed, not
 * just a first assignment (ADR 0015 point 2). */
export function canAssignManufacturer(role: UserRole, protoRequest: ProtoRequestStage4): boolean {
  if (role !== 'PMO' && role !== 'ADMIN') return false
  return protoRequest.confirmedAt === null
}

/** FINANCE/ADMIN, only once a manufacturer is assigned, no PO yet, and not
 * confirmed - mirrors `protoRequestService.uploadPo`'s own 400/409s exactly,
 * so the button is never offered somewhere the API would refuse it anyway. */
export function canUploadPo(role: UserRole, protoRequest: ProtoRequestStage4): boolean {
  if (role !== 'FINANCE' && role !== 'ADMIN') return false
  if (protoRequest.confirmedAt !== null) return false
  return protoRequest.manufacturerId !== null && protoRequest.poAttachment === null
}

/** PMO/ADMIN, only once both a manufacturer and a PO are set, and not
 * confirmed yet - mirrors `protoRequestService.confirmProtoRequest`. */
export function canConfirmProtoRequest(role: UserRole, protoRequest: ProtoRequestStage4): boolean {
  if (role !== 'PMO' && role !== 'ADMIN') return false
  if (protoRequest.confirmedAt !== null) return false
  return protoRequest.manufacturerId !== null && protoRequest.poAttachment !== null
}

type ProtoWorkAssignment = Pick<ProtoWork, 'status' | 'assignedMerchandiserId'>

/** PMO/ADMIN, any time before completion - reassignment is allowed, same
 * shape as `canAssignManufacturer` (ADR 0015's own `assignMerchandiser`). */
export function canAssignMerchandiser(role: UserRole, protoWork: Pick<ProtoWork, 'status'>): boolean {
  if (role !== 'PMO' && role !== 'ADMIN') return false
  return protoWork.status !== 'COMPLETED'
}

/**
 * ADR 0015 point 7 (revised 2026-11-08), and point 10 (revised 2026-11-10):
 * once someone is assigned, only that Merchandiser - not any MERCHANDISER
 * member of the Project, and not ADMIN either - may reconfirm the delivery
 * date or complete the work. This is the assigned person's own job; if
 * they're unavailable, PMO reassigns rather than an admin standing in with
 * no record of why (ADR 0009's reasoning, applied here even though this
 * isn't two-party adjudication). A still-QUEUED ProtoWork (nobody assigned)
 * has no one who can do this yet - the 409 that causes is a business-rule
 * failure, not a role problem.
 */
function isAssignedMerchandiser(role: UserRole, actorId: string, protoWork: ProtoWorkAssignment): boolean {
  return role === 'MERCHANDISER' && protoWork.assignedMerchandiserId === actorId
}

/** MERCHANDISER (the assignee only), while not yet completed - no ADMIN
 * carve-in (revised 2026-11-10). */
export function canReconfirmDeliveryDate(
  role: UserRole,
  actorId: string,
  protoWork: ProtoWorkAssignment,
): boolean {
  if (!isAssignedMerchandiser(role, actorId, protoWork)) return false
  return protoWork.status !== 'COMPLETED'
}

/**
 * PMO/ENGINEERING may always post (no ownership restriction - the
 * assignment check only ever applied to MERCHANDISER, ADR 0015 point 7); a
 * MERCHANDISER may only if they're the assignee. No ADMIN carve-in either
 * way (revised 2026-11-10), even though PMO/ENGINEERING's own access here
 * isn't ownership-restricted. Not once completed, regardless of role.
 */
export function canPostProtoWorkUpdate(
  role: UserRole,
  actorId: string,
  protoWork: ProtoWorkAssignment & Pick<ProtoWork, 'status'>,
): boolean {
  if (protoWork.status === 'COMPLETED') return false
  if (role === 'PMO' || role === 'ENGINEERING') return true
  return isAssignedMerchandiser(role, actorId, protoWork)
}

/** MERCHANDISER (the assignee only), and only once actually assigned -
 * `completeProtoWork` 409s a still-`QUEUED` ProtoWork (ADR 0015 point 8).
 * No ADMIN carve-in (revised 2026-11-10). */
export function canCompleteProtoWork(
  role: UserRole,
  actorId: string,
  protoWork: ProtoWorkAssignment,
): boolean {
  if (!isAssignedMerchandiser(role, actorId, protoWork)) return false
  return protoWork.status === 'ASSIGNED'
}
