import type {
  ManufacturerMaster,
  Project,
  ProtoRequest,
  ProtoWork,
  QaResourceMaster,
  QualityOrder,
  Shipping,
  TechPackDetail,
  TechPackListItem,
  TechPackRemark,
  TechPackVersion,
  UserRole,
  UserSummary,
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

/** ADR 0018 (D1): same gate as `canManageMembers` - cancelling is a
 * planning decision ("we're no longer pursuing this"), not a sign-off
 * adjudication, so there's no ADR 0009 carve-out to apply here. Only
 * while `ACTIVE` - nothing to cancel from `CANCELLED` or `COMPLETED`. */
export function canCancelProject(role: UserRole, project: Pick<Project, 'status'>): boolean {
  if (role !== 'PMO' && role !== 'ADMIN') return false
  return project.status === 'ACTIVE'
}

/** ADR 0018 (D1): ADMIN only - narrower than cancel's own PMO-or-ADMIN
 * gate, since undoing a cancellation is a correction/override, not a
 * routine planning action (same reasoning as the `ADD_PMO` safety net,
 * ADR 0017). Only while `CANCELLED`. */
export function canReopenProject(role: UserRole, project: Pick<Project, 'status'>): boolean {
  if (role !== 'ADMIN') return false
  return project.status === 'CANCELLED'
}

/** ADR 0018 (D1): same PMO-or-ADMIN gate as cancel; `canDelete` is the
 * API's own up-front check (zero Tech Packs ever) - never offered
 * speculatively. */
export function canDeleteProject(role: UserRole, project: Pick<Project, 'canDelete'>): boolean {
  if (role !== 'PMO' && role !== 'ADMIN') return false
  return project.canDelete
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
 * ADR 0018 (D1): standalone cancel, before Management's decision - same
 * PRODUCT_DESIGNER/ADMIN gate as creating a TechPack/uploading a version,
 * since this is the mirror-image action. Mirrors the server's own guard:
 * blocked once voided (already handled some other way) or once any version
 * has an approval - a REJECTED one already implies `voidedAt` is set
 * (handled by the first check), so the only other value that can exist on a
 * non-voided TechPack is APPROVED, which is exactly what makes it too late.
 */
export function canCancelTechPack(role: UserRole, techPack: Pick<TechPackDetail, 'voidedAt' | 'versions'>): boolean {
  if (role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN') return false
  if (techPack.voidedAt !== null) return false
  return !techPack.versions.some((v) => v.approval !== null)
}

/** ADR 0018 (D1): same gate as `canCancelTechPack`; `canDelete` is the
 * API's own up-front check (zero versions ever) - never offered
 * speculatively. */
export function canDeleteTechPack(role: UserRole, techPack: Pick<TechPackDetail, 'canDelete'>): boolean {
  if (role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN') return false
  return techPack.canDelete
}

/** ADR 0018 (D1): same gate as `canCancelTechPack`/`canDeleteTechPack` -
 * whoever could have uploaded this version may remove their own mistake.
 * `canDelete` is the API's own up-front check (latest version, nothing
 * downstream yet). */
export function canDeleteTechPackVersion(role: UserRole, version: Pick<TechPackVersion, 'canDelete'>): boolean {
  if (role !== 'PRODUCT_DESIGNER' && role !== 'ADMIN') return false
  return version.canDelete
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

/** ADR 0018 (D1): no role check at all, unlike every other `canDelete*`
 * predicate here - `canDelete` is already computed per-actor server-side
 * (author-only, within the 15-minute window, nothing happened on the
 * version since), so there's no separate role gate left to apply on top of
 * it. */
export function canDeleteTechPackRemark(remark: Pick<TechPackRemark, 'canDelete'>): boolean {
  return remark.canDelete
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

/** ADR 0018 (D1, N6): same PMO-or-ADMIN gate as every other Manufacturer
 * action; `canDelete` is the API's own up-front check (never used on a
 * Proto Request) - never offered speculatively. */
export function canDeleteManufacturer(role: UserRole, manufacturer: Pick<ManufacturerMaster, 'canDelete'>): boolean {
  if (role !== 'PMO' && role !== 'ADMIN') return false
  return manufacturer.canDelete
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

// ---------------------------------------------------------------------------
// User management (ADR 0010/0011). `/users` is already ADMIN-only end to
// end (the route itself 404s everyone else via RequireRole) - this one
// predicate exists only to decide whether the Delete button on a given row
// should be offered at all, same reasoning as every `canDelete*` function
// above.
// ---------------------------------------------------------------------------

/** ADR 0018 (D1, N4): ADMIN only (matches the route); `canDelete` is the
 * API's own up-front check (zero rows across every history-bearing
 * relation on `User`) - never offered speculatively. */
export function canDeleteUser(role: UserRole, user: Pick<UserSummary, 'canDelete'>): boolean {
  if (role !== 'ADMIN') return false
  return user.canDelete
}

// ---------------------------------------------------------------------------
// Slice C: QA resource master, Quality Order (Stage 6), Shipping (ADR 0020
// in the API). Four of the gates below are ownership-restricted to the
// specific Merchandiser assigned to the Quality Order itself - not
// ProtoWork's own assignment, which can point at a different column by now
// (ADR 0020 point 4) - no ADMIN carve-in, mirroring ADR 0015 point
// 7/10's precedent for Proto Work. `decide` is PRODUCT_DESIGNER/PMO, no
// ADMIN carve-out either (ADR 0009's reasoning - genuine dual sign-off).
// `reassignQualityOrderMerchandiser` is PMO's own single-party operational
// action and does carve ADMIN in, same as ProtoWork's assign/reassign.
// ---------------------------------------------------------------------------

/** PMO/ADMIN only, end to end (`/qa-resources`) - ADR 0020 point 1. */
export function canManageQaResources(role: UserRole): boolean {
  return role === 'PMO' || role === 'ADMIN'
}

/** ADR 0020: same PMO-or-ADMIN gate as every other QA resource action;
 * `canDelete` is the API's own up-front check (never used on a Quality
 * Order) - never offered speculatively. */
export function canDeleteQaResource(role: UserRole, qaResource: Pick<QaResourceMaster, 'canDelete'>): boolean {
  if (role !== 'PMO' && role !== 'ADMIN') return false
  return qaResource.canDelete
}

type QualityOrderAssignment = Pick<QualityOrder, 'status' | 'assignedMerchandiserId'>

function isAssignedQualityOrderMerchandiser(role: UserRole, actorId: string, qualityOrder: QualityOrderAssignment): boolean {
  return role === 'MERCHANDISER' && qualityOrder.assignedMerchandiserId === actorId
}

/** Step 25 - reassignable any time before `SUBMITTED`/`APPROVED`. */
export function canAssignQaResource(role: UserRole, actorId: string, qualityOrder: QualityOrderAssignment): boolean {
  if (!isAssignedQualityOrderMerchandiser(role, actorId, qualityOrder)) return false
  return qualityOrder.status !== 'SUBMITTED' && qualityOrder.status !== 'APPROVED'
}

/** Step 26 - allowed while `AWAITING_QA`/`INSPECTED`/`REWORK`; a `FAIL`
 * outcome moves straight to `REWORK` (ADR 0020 point 2a), so this control
 * never needs to be hidden for an already-failed result specifically. */
export function canEnterInspectionResult(role: UserRole, actorId: string, qualityOrder: QualityOrderAssignment): boolean {
  if (!isAssignedQualityOrderMerchandiser(role, actorId, qualityOrder)) return false
  return qualityOrder.status === 'AWAITING_QA' || qualityOrder.status === 'INSPECTED' || qualityOrder.status === 'REWORK'
}

/** Step 27 - only once a PASS inspection result is recorded. */
export function canSubmitQualityOrder(role: UserRole, actorId: string, qualityOrder: QualityOrderAssignment): boolean {
  if (!isAssignedQualityOrderMerchandiser(role, actorId, qualityOrder)) return false
  return qualityOrder.status === 'INSPECTED'
}

type QualityOrderDecisionState = Pick<QualityOrder, 'status' | 'productDesignerDecision' | 'pmoDecision'>

/** §13's dual sign-off - each role clears only once `SUBMITTED` and its own
 * decision slot is still empty, independent of the other's. */
export function canDecideQualityOrder(role: UserRole, qualityOrder: QualityOrderDecisionState): boolean {
  if (role !== 'PRODUCT_DESIGNER' && role !== 'PMO') return false
  if (qualityOrder.status !== 'SUBMITTED') return false
  return role === 'PRODUCT_DESIGNER' ? qualityOrder.productDesignerDecision === null : qualityOrder.pmoDecision === null
}

/** Rework (ADR 0020 point 2b, SOP silent) - only while `REWORK`. */
export function canSetReinspectionDate(role: UserRole, actorId: string, qualityOrder: QualityOrderAssignment): boolean {
  if (!isAssignedQualityOrderMerchandiser(role, actorId, qualityOrder)) return false
  return qualityOrder.status === 'REWORK'
}

/** MERCHANDISER only (unlike Proto Work's own update thread, which also
 * allows PMO/ENGINEERING) - the assignee only, not once `APPROVED`. */
export function canPostQualityOrderUpdate(role: UserRole, actorId: string, qualityOrder: QualityOrderAssignment): boolean {
  if (qualityOrder.status === 'APPROVED') return false
  return isAssignedQualityOrderMerchandiser(role, actorId, qualityOrder)
}

/** ADR 0020 point 4: PMO/ADMIN, no status restriction - this exists
 * specifically to fix a Quality Order/Shipping whose assigned Merchandiser
 * was deactivated after their Proto Work had already completed, which can
 * happen at any status, including after `APPROVED` while `Shipping` is
 * still incomplete. */
export function canReassignQualityOrderMerchandiser(role: UserRole): boolean {
  return role === 'PMO' || role === 'ADMIN'
}

/** Step 29 - the Merchandiser assigned to the *Quality Order* (Shipping has
 * no ownership column of its own, ADR 0020), while not yet completed. */
export function canCompleteShipping(
  role: UserRole,
  actorId: string,
  qualityOrder: Pick<QualityOrder, 'assignedMerchandiserId'>,
  shipping: Pick<Shipping, 'completedAt'>,
): boolean {
  if (role !== 'MERCHANDISER' || qualityOrder.assignedMerchandiserId !== actorId) return false
  return shipping.completedAt === null
}
