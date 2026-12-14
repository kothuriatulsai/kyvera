// JSON response shapes for the API — dates are ISO strings on the wire, not
// Date objects. Kept as plain unions/interfaces (no enums) so the web app's
// `erasableSyntaxOnly` config can consume them.

export const APPROVAL_DECISIONS = ["APPROVED", "REJECTED"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/** Final role set (ADR 0010). */
export const USER_ROLES = [
  "ADMIN",
  "FINANCE",
  "PMO",
  "PRODUCT_DESIGNER",
  "ENGINEERING",
  "MANAGEMENT",
  "MERCHANDISER",
] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  /** ADR 0010/0011: accounts are deactivated, never deleted. */
  isActive: boolean;
  /** Set by an admin password reset; cleared by this user's own successful
   * change-password. While true, every endpoint except `GET /auth/me` and
   * `POST /auth/change-password` returns 403 (ADR 0011) - the web app must
   * force this user to the change-password screen. */
  mustChangePassword: boolean;
  createdAt: string;
  /** ADR 0018 (N4, D1): true only if this user has zero rows across every
   * history-bearing relation - almost never true past day one. Drives
   * whether `UsersPage` offers Delete or just Deactivate, so the admin never
   * clicks Delete only to be told no. */
  canDelete: boolean;
}

/**
 * Who is calling, as proven by a verified access token. Deliberately just
 * identity and role — assignments and ownership can change between logins, so
 * they are looked up per request rather than baked into the token.
 */
export interface AuthActor {
  id: string;
  role: UserRole;
}

/** Claims inside the access token (a JWT signed with HS256). */
export interface AccessTokenClaims {
  /** The user id. */
  sub: string;
  role: UserRole;
  /** Issued-at and expiry, seconds since the epoch (standard JWT claims). */
  iat: number;
  exp: number;
  /** Issued-at again, but milliseconds (ADR 0011) - the standard `iat`
   * above is too coarse to reliably order against a password change that
   * can land in the same second. */
  iatMs: number;
  /** The `UserSession` (ADR 0012) this token was minted for - lets the API
   * reject it the instant that session is revoked, rather than waiting out
   * the token's own short lifetime. */
  sid: string;
}

/** Body of `POST /auth/login`. */
export interface LoginRequest {
  email: string;
  password: string;
}

/**
 * Response of `POST /auth/login`, `POST /auth/refresh`, and - as of N3 -
 * `POST /auth/change-password` (ADR 0012 - all three mint a fresh token
 * for a session the caller keeps using, which is the same operation from
 * the caller's point of view whether that session is brand new, renewed,
 * or just reissued after a password change). Send `token` as
 * `Authorization: Bearer <token>`. A refresh-token cookie is set alongside
 * this response; there is nothing about it in the body - it's httpOnly.
 */
export interface LoginResponse {
  token: string;
  tokenType: "Bearer";
  /** Access token lifetime in seconds - short (minutes, not hours): refresh
   * before it runs out, silently, via the cookie. */
  expiresIn: number;
  /** How long the *session* tolerates no refresh at all before it can no
   * longer be renewed (ADR 0012) - the web app uses this to time its idle
   * warning and to decide whether it's worth attempting a proactive
   * refresh at all. */
  idleTimeoutSeconds: number;
  user: UserSummary;
}

/**
 * ADR 0019 (N8): the shape of a 409 that's blocking an action because it
 * would strand one or more Projects or Proto Works without anyone who can
 * act on them - every such response carries this alongside the plain
 * `error` string every API error already has, so the web app can render
 * real `<Link>`s per item instead of (or alongside) the message text. Never
 * both `projects` and `protoWorks` at once in practice - whichever a given
 * block is actually naming (a "last active role member" block names
 * Projects; the assigned-Merchandiser block names Proto Works) - but both
 * are valid shapes since they're different kinds of list.
 */
export interface BlockedActionError {
  error: string;
  projects?: { id: string; code: string; name: string }[];
  protoWorks?: { id: string; code: string }[];
}

// ---------------------------------------------------------------------------
// SOP domain (ADR 0006/0007/0010 in the API) — Project, TechPack + versions,
// Engineering confirmation / Management approval, Proto Request.
// ---------------------------------------------------------------------------

export const PROJECT_PHASES = ["PROTO", "BULK"] as const;
export type ProjectPhase = (typeof PROJECT_PHASES)[number];

/** ADR 0018 (D1): `CANCELLED` is an extension the SOP never mentions -
 * generalizes TechPack's own void shape, set by PMO/ADMIN via a new cancel
 * action, never cascaded to child rows. */
export const PROJECT_STATUSES = ["ACTIVE", "COMPLETED", "CANCELLED"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** Shape of `GET /projects`, `GET /projects/:id`, and the response of `POST /projects`. */
export interface Project {
  id: string;
  code: string;
  name: string;
  productName: string;
  productCategory: string | null;
  phase: ProjectPhase;
  status: ProjectStatus;
  protoCompletedAt: string | null;
  completedAt: string | null;
  createdById: string;
  createdBy: UserSummary;
  createdAt: string;
  /** ADR 0018 (D1). All four null unless `status === 'CANCELLED'`. */
  cancelReason: string | null;
  cancelledById: string | null;
  cancelledBy: UserSummary | null;
  cancelledAt: string | null;
  /** ADR 0018 (D1): true only if zero `TechPack` rows exist for this
   * Project, ever. Drives whether the detail page offers Delete or Cancel. */
  canDelete: boolean;
}

/** Body of `POST /projects/:id/cancel`. PMO (project member) or ADMIN;
 * 409s if already COMPLETED/CANCELLED, or if any ProtoRequest is unconfirmed
 * or any ProtoWork is uncompleted (ADR 0018, D1) - naming each by code. */
export interface CancelProjectRequest {
  reason: string;
}

/** Body of `POST /projects/:id/reopen`. ADMIN only (narrower than cancel's
 * own PMO-or-ADMIN gate - undoing a cancellation is a correction, not a
 * routine planning action); 409s unless `status === 'CANCELLED'` (ADR
 * 0018, D1). */
export interface ReopenProjectRequest {
  reason: string;
}

/** Body of `POST /projects`. PMO or ADMIN only. */
export interface CreateProjectRequest {
  name: string;
  productName: string;
  productCategory?: string;
  /** ADR 0017: required when the creating user is ADMIN; ignored for PMO. */
  pmoUserId?: string;
}

/**
 * ADR 0013, layer A: who may see a Project at all. `ADMIN`/`PMO`/
 * `MANAGEMENT` see every Project regardless of this table - everyone else
 * needs a row here. Shape of `GET /projects/:id/members` (one per member)
 * and the response of `POST /projects/:id/members`.
 */
export interface ProjectMember {
  id: string;
  projectId: string;
  userId: string;
  user: UserSummary;
  addedById: string;
  addedBy: UserSummary;
  addedAt: string;
}

/** Body of `POST /projects/:id/members`. PMO or ADMIN only; the target must
 * be active and not a see-all role (ADMIN/PMO/MANAGEMENT already see every
 * Project, so adding one would be a no-op roster entry). */
export interface AddProjectMemberRequest {
  userId: string;
}

/** Shape of `GET /users/:id/projects` (ADR 0013's "other direction" of
 * `ProjectMember`, shown on the Users page) - one entry per Project the
 * user is a member of. */
export interface ProjectMembership {
  id: string;
  projectId: string;
  project: { id: string; code: string; name: string };
  userId: string;
  addedById: string;
  addedAt: string;
}

/** File metadata (ADR 0008) - bytes are reachable only through the
 * authenticated `GET /attachments/:id/download`, never a URL on this object. */
export interface Attachment {
  id: string;
  storageKey: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedById: string;
  uploadedBy: UserSummary;
  uploadedAt: string;
  techPackVersionId: string | null;
}

/** One entry in a TechPackVersion's review thread (Stage 3, Engineering half).
 * ADR 0018 (D1): `deletedAt` set means `body` has already been replaced
 * server-side with a deletion notice - soft-delete, the row/author/timestamp
 * always stay (nothing references a remark, so there's no FK to police it;
 * an outright gap would be the wrong shape for part of §13's review record). */
export interface TechPackRemark {
  id: string;
  techPackVersionId: string;
  authorId: string;
  author: UserSummary;
  body: string;
  createdAt: string;
  deletedAt: string | null;
  deletedById: string | null;
  deletedBy: UserSummary | null;
  /** True only for the author, within 15 minutes of posting, and only if
   * nothing has happened on the version since (no later remark,
   * confirmation, or new version) - no ADMIN exemption (ADR 0009's
   * reasoning extended: no special power to rewrite review history). */
  canDelete: boolean;
}

/** Body of `POST /tech-packs/:id/versions/:versionNumber/remarks`. ENGINEERING,
 * PRODUCT_DESIGNER or ADMIN; response is the created `TechPackRemark`. */
export interface AddTechPackRemarkRequest {
  body: string;
}

/** Engineering's sign-off on one exact TechPackVersion (Stage 3). Also the
 * response shape of `POST .../confirm`. */
export interface TechPackConfirmation {
  id: string;
  techPackVersionId: string;
  confirmedById: string;
  confirmedBy: UserSummary;
  confirmedAt: string;
}

/** Management's decision on one exact TechPackVersion (Stage 3). */
export interface TechPackApproval {
  id: string;
  techPackVersionId: string;
  decision: ApprovalDecision;
  decidedById: string;
  decidedBy: UserSummary;
  decidedAt: string;
  notes: string | null;
}

/** Body of `POST /tech-packs/:id/versions/:versionNumber/decision`. MANAGEMENT
 * only; `notes` is required when rejecting. */
export interface DecideTechPackVersionRequest {
  decision: ApprovalDecision;
  notes?: string;
}

/** One revision of a TechPack, always nested under `TechPackDetail.versions`
 * (there is no standalone "get one version" endpoint). */
export interface TechPackVersion {
  id: string;
  techPackId: string;
  versionNumber: number;
  notes: string | null;
  uploadedById: string;
  uploadedBy: UserSummary;
  uploadedAt: string;
  /** Oldest first. */
  attachments: Attachment[];
  /** Oldest first. */
  remarks: TechPackRemark[];
  confirmation: TechPackConfirmation | null;
  approval: TechPackApproval | null;
  /** ADR 0018 (D1): true only if this is the latest version of its TechPack
   * and has no remark/confirmation/approval/ProtoRequest yet. */
  canDelete: boolean;
}

/** Shape of `GET /tech-packs/:id/versions` is nested here, newest first (there
 * is no separate endpoint for it) - see `TechPackListItem` for the narrower
 * `GET /tech-packs` list shape. Also the response of `POST /tech-packs`,
 * `POST .../versions`, and the `techPack` field of `POST .../decision`'s
 * response. */
export interface TechPackDetail {
  id: string;
  code: string;
  projectId: string;
  /** `status` lets the web app hide every TechPack action once the Project
   * is `CANCELLED` (ADR 0018, D1) - `assertProjectActive` already blocks
   * each of them server-side; this is purely so the control isn't offered
   * at all, rather than failing with a 409 it can't act on. */
  project: { id: string; code: string; name: string; phase: ProjectPhase; status: ProjectStatus };
  phase: ProjectPhase;
  createdById: string;
  createdBy: UserSummary;
  createdAt: string;
  voidedAt: string | null;
  voidedById: string | null;
  voidedBy: UserSummary | null;
  voidReason: string | null;
  /** ADR 0018 (D1): which of the two void paths produced the three fields
   * above - `null` unless `voidedAt` is set. Drives the display ("Voided by
   * Management (rejected)" vs "Cancelled by X - reason") - not inferred from
   * `supersededBy`, since a REJECTED successor can later be hard-deleted on
   * its own, which would otherwise silently flip the inferred answer. */
  voidedVia: "REJECTED" | "CANCELLED" | null;
  supersedesId: string | null;
  supersedes: { id: string; code: string } | null;
  /** The TechPack that replaced this one, if Management rejected it. */
  supersededBy: { id: string; code: string } | null;
  /** Newest first. For MANAGEMENT, narrowed to confirmed versions only
   * (ADR 0013) - not necessarily every version that exists. */
  versions: TechPackVersion[];
  /** MANAGEMENT only (ADR 0013): true if a version newer than any shown
   * above exists but isn't confirmed yet - absent/false for every other
   * role, which always sees the real latest version. The web app uses this
   * to hide the decision form and explain why, rather than letting Management
   * decide on a version that `decideTechPackVersion` would refuse anyway
   * (409 - no longer the latest). */
  hasPendingNewerVersion?: boolean;
  /** ADR 0018 (D1): true only if this TechPack has zero `TechPackVersion`
   * rows (a placeholder created by mistake). Independent of `voidedAt` -
   * voiding/cancelling is the alternative once this is false. */
  canDelete: boolean;
}

/** Body of `POST /tech-packs/:id/cancel`. PMO (project member) or ADMIN;
 * 409s if already voided, or if the latest version is already approved
 * (ADR 0018, D1). Writes the same voidedAt/voidedById/voidReason fields the
 * reject flow uses, but creates no successor TechPack. */
export interface CancelTechPackRequest {
  reason: string;
}

/** Response of `POST /tech-packs/:id/versions/:versionNumber/decision`. On
 * `REJECTED`, `techPack` is the *new* successor TechPack (zero versions of
 * its own yet), not the one just decided on, and `protoRequest` is null. */
export interface DecideTechPackVersionResponse {
  decision: ApprovalDecision;
  techPack: TechPackDetail;
  protoRequest: ProtoRequest | null;
}

/** Shape of each entry in `GET /tech-packs` (narrower than `GET /tech-packs/:id` —
 * no `versions`, `supersedes`/`supersededBy` or `voidedBy`). */
export interface TechPackListItem {
  id: string;
  code: string;
  projectId: string;
  project: { id: string; code: string; name: string };
  phase: ProjectPhase;
  createdById: string;
  createdBy: UserSummary;
  createdAt: string;
  voidedAt: string | null;
  voidedById: string | null;
  voidReason: string | null;
  /** ADR 0018 (D1) - see `TechPackDetail.voidedVia`. */
  voidedVia: "REJECTED" | "CANCELLED" | null;
  /** The TechPack this one replaced, if Management rejected it. */
  supersedesId: string | null;
  /** ADR 0018 (D1) - see `TechPackDetail.canDelete`. */
  canDelete: boolean;
}

/**
 * Shape of `GET /proto-requests`, `GET /proto-requests/:id`, and the
 * `protoRequest` field of `POST .../decision`'s response when approved.
 * `techPackVersion` carries the pinned version's own files and approval
 * directly (ADR 0013) - Finance/Merchandiser's only lens into a Tech Pack
 * is through this record, so it has to be self-contained; they can't fetch
 * `GET /tech-packs/:id` to fill in the rest themselves.
 *
 * ADR 0015, Stage 4: `manufacturer`/`poAttachment`/`agreedDeliveryDate`/etc.
 * are populated progressively (assign manufacturer -> upload PO -> confirm)
 * and locked in once `confirmedAt` is set. `protoWork` is non-null exactly
 * when `confirmedAt` is.
 */
export interface ProtoRequest {
  id: string;
  code: string;
  projectId: string;
  project: { id: string; code: string; name: string };
  techPackVersionId: string;
  techPackVersion: {
    id: string;
    versionNumber: number;
    techPack: { id: string; code: string };
    /** Oldest first. */
    attachments: Attachment[];
    approval: TechPackApproval | null;
  };
  manufacturerId: string | null;
  manufacturer: ManufacturerMaster | null;
  manufacturerAssignedAt: string | null;
  manufacturerAssignedById: string | null;
  manufacturerAssignedBy: UserSummary | null;
  commercialNotes: string | null;
  poAttachment: Attachment | null;
  agreedDeliveryDate: string | null;
  confirmationNote: string | null;
  confirmedAt: string | null;
  confirmedById: string | null;
  confirmedBy: UserSummary | null;
  protoWork: { id: string; code: string; status: ProtoWorkStatus } | null;
  createdAt: string;
}

/** Body of `POST /proto-requests/:id/manufacturer`. PMO or ADMIN; allowed
 * again (reassignment) until the Proto Request is confirmed, then 409s. */
export interface AssignManufacturerRequest {
  manufacturerId: string;
  commercialNotes?: string;
}

/** Body of `POST /proto-requests/:id/confirm`. PMO or ADMIN; requires a
 * manufacturer and PO already set, 400s otherwise. Creates the `ProtoWork`
 * returned on the response's `protoWork` field. */
export interface ConfirmProtoRequestRequest {
  agreedDeliveryDate: string;
  confirmationNote?: string;
}

// ---------------------------------------------------------------------------
// Manufacturer master, Proto Request Stage 4 fields (above), Proto Work
// Stage 5 (ADR 0015 in the API).
// ---------------------------------------------------------------------------

/** Master data (ADR 0006 point 7) - not a `users` row, no `code` (the SOP's
 * own traceability table doesn't name one for Manufacturer). Shape of
 * `GET /manufacturers` entries and the response of `POST /manufacturers`. */
export interface ManufacturerMaster {
  id: string;
  name: string;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  isActive: boolean;
  createdById: string;
  createdAt: string;
  /** ADR 0018 (N6, D1): true only if zero `ProtoRequest` rows ever
   * reference this Manufacturer. */
  canDelete: boolean;
}

/** Body of `POST /manufacturers` and `PATCH /manufacturers/:id` (all fields
 * optional on the latter). PMO or ADMIN only. */
export interface CreateManufacturerRequest {
  name: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
}

export type UpdateManufacturerRequest = Partial<CreateManufacturerRequest>;

export const PROTO_WORK_STATUSES = ["QUEUED", "ASSIGNED", "COMPLETED"] as const;
export type ProtoWorkStatus = (typeof PROTO_WORK_STATUSES)[number];

/** One entry in a ProtoWork's delivery-date history (step 22's periodic
 * reconfirmation), always nested under `ProtoWork.deliveryConfirmations` -
 * newest first, paired with `ProtoWork.currentDeliveryDate` as current state. */
export interface ProtoWorkDeliveryConfirmation {
  id: string;
  protoWorkId: string;
  deliveryDate: string;
  confirmedById: string;
  confirmedBy: UserSummary;
  notes: string | null;
  confirmedAt: string;
}

/** Body of `POST /proto-work/:id/delivery-confirmations`. MERCHANDISER or
 * ADMIN; 409s once the ProtoWork is completed. */
export interface AddDeliveryConfirmationRequest {
  deliveryDate: string;
  notes?: string;
}

/** One entry in a ProtoWork's "remarks/chat updates" thread (step 21),
 * always nested under `ProtoWork.updates` - oldest first, like a chat log. */
export interface ProtoWorkUpdate {
  id: string;
  protoWorkId: string;
  authorId: string;
  author: UserSummary;
  body: string;
  createdAt: string;
}

/** Body of `POST /proto-work/:id/updates`. */
export interface AddProtoWorkUpdateRequest {
  body: string;
}

/** Shape of `GET /proto-work`, `GET /proto-work/:id`, and the response of
 * every Proto Work write action. Stage 5's output - one row per confirmed
 * `ProtoRequest`. */
export interface ProtoWork {
  id: string;
  code: string;
  projectId: string;
  project: { id: string; code: string; name: string };
  protoRequestId: string;
  protoRequest: { id: string; code: string };
  status: ProtoWorkStatus;
  assignedMerchandiserId: string | null;
  assignedMerchandiser: UserSummary | null;
  assignedAt: string | null;
  assignedById: string | null;
  assignedBy: UserSummary | null;
  /** The current, live value - see `deliveryConfirmations` for its history. */
  currentDeliveryDate: string;
  completedAt: string | null;
  completedById: string | null;
  completedBy: UserSummary | null;
  createdAt: string;
  /** Newest first. */
  deliveryConfirmations: ProtoWorkDeliveryConfirmation[];
  /** Oldest first. */
  updates: ProtoWorkUpdate[];
}

/** Body of `POST /proto-work/:id/assign`. PMO or ADMIN; `merchandiserId`
 * must already be an active MERCHANDISER member of the Project. */
export interface AssignProtoWorkRequest {
  merchandiserId: string;
}

// ---------------------------------------------------------------------------
// User management (ADR 0010/0011 in the API). Accounts are created, role-
// changed, deactivated/reactivated and password-reset by an admin - there is
// no self-registration. `ChangePasswordRequest` is the one exception: any
// user can change their own password (needed to clear `mustChangePassword`
// after an admin reset).
// ---------------------------------------------------------------------------

/** Body of `POST /users`. ADMIN only; no password field - the server
 * generates a one-time temporary password, same as a reset (ADR 0011), so
 * the admin never learns a password the user might reuse elsewhere.
 * Response: 201 with a `TemporaryPasswordResponse`. */
export interface CreateUserRequest {
  name: string;
  email: string;
  role: UserRole;
}

/** Body of `PATCH /users/:id/role`. ADMIN only. */
export interface ChangeUserRoleRequest {
  role: UserRole;
}

/** Body of `POST /users/:id/deactivate`. ADMIN only. ADR 0019 (N8): without
 * `force`, deactivating the last active PMO/PRODUCT_DESIGNER/ENGINEERING
 * member of one or more Projects, the last active MANAGEMENT user, or the
 * assigned Merchandiser on an uncompleted Proto Work 409s with a
 * `BlockedActionError` naming every one. `force: true` re-submits the same
 * request after the admin has seen and confirmed that list in a
 * `ConfirmDialog` ("Deactivate anyway") - the server recomputes the
 * consequences itself rather than trusting whatever the client echoes
 * back, then atomically creates the matching safety-net state (a Proto
 * Work reset to `QUEUED`, an audit `ForcedDeactivation` row) before
 * deactivating. */
export interface DeactivateUserRequest {
  force?: boolean;
}

/** Response of `POST /users` (201) and `POST /users/:id/reset-password`
 * (200). ADMIN only; neither takes a password from the admin - the server
 * generates one (ADR 0011) and sets `user.mustChangePassword`.
 * `temporaryPassword` is returned exactly once - nothing persists it in
 * plaintext, and there's no way to see it again after this response. */
export interface TemporaryPasswordResponse {
  user: UserSummary;
  temporaryPassword: string;
}

/** Body of `POST /auth/change-password`. Any authenticated user, for their
 * own account - the one way to clear `mustChangePassword` after an admin
 * reset. Requires the current password. */
export interface ChangePasswordRequest {
  currentPassword: string;
  /** 8 to 128 characters. */
  newPassword: string;
}

// ---------------------------------------------------------------------------
// Attachment upload policy (ADR 0008 in the API) — shared so the web upload
// form can reject a disallowed file *before* sending it, with the exact same
// rule the API enforces regardless. The API's own copy of these (previously
// in apps/api/src/services/storage/AttachmentStorage.ts) now just re-exports
// them from here, so there is one definition, not two that could drift.
// ---------------------------------------------------------------------------

export const MAX_ATTACHMENT_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

export const ALLOWED_ATTACHMENT_EXTENSIONS = [
  "pdf",
  "doc",
  "docx",
  "dwg",
  "dxf",
  "step",
  "stp",
  "png",
  "jpg",
  "jpeg",
] as const;

export function isAllowedAttachmentExtension(originalName: string): boolean {
  const ext = originalName.split(".").pop()?.toLowerCase();
  return ext !== undefined && (ALLOWED_ATTACHMENT_EXTENSIONS as readonly string[]).includes(ext);
}

// ---------------------------------------------------------------------------
// U4 (ADR 0015 addendum): "today"/"tomorrow" for the delivery-date fields
// (Stage 4's agreed delivery date, Stage 5's reconfirmation) is evaluated in
// the business's own timezone, not the server's UTC clock or the browser's
// local zone - shared the same way as the attachment policy above, one
// definition read by both sides rather than two that could drift.
//
// The API's `BUSINESS_TIMEZONE` env var can still override this default for
// that side (`apps/api/src/config.ts`'s `getBusinessTimezone`) - the web app
// always validates against this literal constant, since it has no
// config-fetch mechanism to learn about that override. No other client
// config is fetched that way either, and overriding this specific value in
// practice isn't expected - see the ADR for the full reasoning.
// ---------------------------------------------------------------------------

// NiTISI operates in the UK - this observes the GMT/BST switch itself, so
// no separate DST handling is needed anywhere this is used.
export const BUSINESS_TIMEZONE = "Europe/London";

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function dateFormatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = dateFormatterCache.get(timeZone);
  if (!formatter) {
    // en-CA formats as YYYY-MM-DD directly - no string surgery needed, and
    // the result sorts/compares correctly as a plain string.
    formatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    dateFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

/** `YYYY-MM-DD` for `instant` (default: now) as read on a calendar in
 * `timeZone`. Throws `RangeError` if `timeZone` isn't a recognized IANA
 * identifier. */
export function calendarDateIn(timeZone: string, instant: Date = new Date()): string {
  return dateFormatterFor(timeZone).format(instant);
}

// ---------------------------------------------------------------------------
// "My tasks" + notifications (ADR 0014). Tasks are computed on every request,
// never stored - every query behind them is scoped through services/
// visibility.ts, so a task can never point at something its viewer isn't
// allowed to open. Notifications are a stored, append-only event log,
// written in the same transaction as the action that caused them.
// ---------------------------------------------------------------------------

export const TASK_TYPES = [
  "UPLOAD_FIRST_VERSION",
  "ADDRESS_REMARKS",
  "REVIEW_VERSION",
  "DECIDE_VERSION",
  "WAITING_FOR_DESIGN",
  // ADR 0015 (Slice B).
  "ASSIGN_MANUFACTURER",
  "UPLOAD_PO",
  "CONFIRM_PROTO_REQUEST",
  "ASSIGN_MERCHANDISER",
  "RECONFIRM_DELIVERY_DATE",
  // B1 (bug, Slice B hardening): a PRODUCT_DESIGNER's own "no active Tech
  // Pack yet" task for a Project they're a member of - distinct from
  // UPLOAD_FIRST_VERSION, which only fires once a (possibly zero-version)
  // TechPack row already exists.
  "CREATE_TECH_PACK",
  // PMO's own "this Project has nobody to do design work" task - a
  // Project can have an active Tech Pack already and still need this (its
  // only designer was removed/deactivated since), so it's independent of
  // CREATE_TECH_PACK/WAITING_FOR_DESIGN, which are both about Tech Pack
  // state, not membership.
  "ADD_PRODUCT_DESIGNER",
  // ADR 0017: ADMIN-only safety net - a Project with no active PMO member at
  // all (a migration leftover, or a gap before N8's deactivate/role-change
  // guard lands). Not the primary mechanism - see the ADR.
  "ADD_PMO",
  // ADR 0018 (N6, #38): PMO's task when a Manufacturer assigned to one of
  // their Projects' unconfirmed Proto Requests gets deactivated - reassignment
  // pre-confirm is already allowed (canAssignManufacturer). Not raised for a
  // confirmed Proto Request/active Proto Work - the PO's already issued and
  // work continues unchanged, just with an "inactive" badge.
  "REASSIGN_MANUFACTURER",
  // ADR 0019 (N8): the Engineering mirror of ADD_PRODUCT_DESIGNER - a
  // Project with a Tech Pack whose latest version has no confirmation yet
  // and no active ENGINEERING member left to give one. Visible to *both*
  // that Project's PMO members and ADMIN (unlike ADD_PRODUCT_DESIGNER,
  // PMO-only, or ADD_PMO, ADMIN-only) - confirm has no ADMIN carve-in at
  // all, so ADMIN needs direct visibility too, not just a PMO's.
  "ADD_ENGINEER",
  // ADR 0019 (N8, row 8): PMO's task when a Proto Request has a
  // manufacturer assigned and no PO yet, and the Project has zero active
  // FINANCE members - not a block (uploading a PO has a working ADMIN
  // fallback and is a one-shot administrative step, not an ongoing
  // responsibility), purely a visibility nudge, same shape as
  // ADD_PRODUCT_DESIGNER/ADD_ENGINEER.
  "ADD_FINANCE_MEMBER",
  // ADR 0019 (N8, row 7): ADMIN-only, system-wide, un-Project-scoped - the
  // one task type that omits projectId/projectCode (see below). Present
  // exactly while zero active MANAGEMENT users exist at all; decide has no
  // ADMIN carve-in either, so this is the same severity class as
  // ADD_ENGINEER, just company-wide instead of per-Project.
  "MANAGEMENT_UNAVAILABLE",
] as const;
export type TaskType = (typeof TASK_TYPES)[number];

/** Shape of each entry in `GET /me/tasks`. `link` is always a path into the
 * web app the viewer can open - a Tech Pack, Project, Proto Request, or
 * Proto Work detail page. */
export interface Task {
  type: TaskType;
  message: string;
  link: string;
  /** Optional only for `MANAGEMENT_UNAVAILABLE` (ADR 0019) - the one task
   * type with no single Project to point at, since it's a system-wide
   * condition (zero active MANAGEMENT users), not a per-Project one. Every
   * other task type always sets both. */
  projectId?: string;
  projectCode?: string;
  techPackId?: string;
  techPackCode?: string;
  versionNumber?: number;
  /** ADR 0015. */
  protoRequestId?: string;
  protoRequestCode?: string;
  protoWorkId?: string;
  protoWorkCode?: string;
  /** U3: when the event that created this task happened - e.g. a Tech
   * Pack's own creation, a remark's timestamp, a version confirmation's
   * timestamp - whichever `taskService`'s per-type logic actually used to
   * decide the task exists. ISO 8601 (UTC); every task uses the same
   * format, so comparing the strings directly sorts correctly. Drives
   * `MyTasksPage`'s "newest first" ordering. */
  occurredAt: string;
  /** U3: true only for `RECONFIRM_DELIVERY_DATE` - the one task type the
   * SOP describes as prompted at a deadline (step 22); the task existing
   * at all already means the reconfirmation interval has passed. Decided
   * server-side so `MyTasksPage` doesn't have to duplicate that rule to
   * pin overdue tasks first. */
  overdue: boolean;
}

export const NOTIFICATION_TYPES = [
  "TECH_PACK_VERSION_UPLOADED",
  "TECH_PACK_REMARK_ADDED",
  "TECH_PACK_VERSION_CONFIRMED",
  "TECH_PACK_VERSION_APPROVED",
  "TECH_PACK_VERSION_REJECTED",
  "PROJECT_MEMBER_ADDED",
  "PROJECT_MEMBER_REMOVED",
  // ADR 0015 (Slice B).
  "MANUFACTURER_ASSIGNED",
  "PROTO_REQUEST_PO_UPLOADED",
  "PROTO_WORK_QUEUED",
  "PROTO_WORK_ASSIGNED",
  "PROTO_WORK_COMPLETED",
  // ADR 0018 (D1).
  "PROJECT_CANCELLED",
  "PROJECT_REOPENED",
  "TECH_PACK_CANCELLED",
  // ADR 0019 (N8): a forced deactivation reset this Proto Work back to
  // QUEUED - the reappearing ASSIGN_MERCHANDISER task alone isn't enough
  // signal for something this disruptive.
  "PROTO_WORK_REASSIGNMENT_NEEDED",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Shape of each entry in `GET /me/notifications`. `readAt` is null until
 * `POST /me/notifications/:id/read` (or `.../read-all`) is called. */
export interface Notification {
  id: string;
  type: NotificationType;
  message: string;
  link: string;
  createdAt: string;
  readAt: string | null;
}

/** Response of `GET /me/notifications`. `nextCursor` is null on the last page. */
export interface NotificationPage {
  items: Notification[];
  nextCursor: string | null;
}
