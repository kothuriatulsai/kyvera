# 0018: Delete vs. cancel/void policy

- Status: Accepted, 2026-12-13 (D1, #31)
- Date: 2026-12-13

## Context

The SOP (§12-13) is explicit about one thing only: a Tech Pack rejected by
Management is *voided*, never deleted, and a new Tech Pack Number is created
in its place. §14 says Finance uses Proto/Bulk Request IDs for accounts
payable, so those can never silently disappear once they exist either. Beyond
that, the SOP says nothing about deleting or cancelling anything — Projects,
Manufacturers, remarks, attachments, memberships. **Every rule below except
the existing reject-voids-a-TechPack behavior is an extension this ADR has
to justify on its own**, not something the SOP already decided — each
entity's row in the table below says so explicitly.

Two existing, unrelated issues get folded in here rather than shipping as
their own ADRs, because both are instances of the same decision this ADR has
to make anyway:

- **N4 (#36)**: delete users.
- **N6 (#38)**: delete manufacturers.

A third (**N5, #37** — Manufacturer name/email uniqueness and merging
existing duplicates) isn't a delete/cancel question at all, but its
deliverable ("the duplicate list, shown before any code is written") is due
at the same checkpoint as this ADR, so it's included below rather than
splitting the review into two passes. **The dev database has zero
`ManufacturerMaster` rows** (confirmed live, 2026-12-13, after N10's reset) —
`seed.ts` never seeded any, so there is nothing to merge right now. The merge
script still ships, for any environment that does have duplicates (including
a future reseed from a backup), and the uniqueness migration checks for
duplicates itself and fails with a clear, named list rather than a raw
constraint error if any exist by the time it runs.

`ConfirmDialog` (#34) already exists and is already wired onto every
approval/completion/rejection action (quick-wins phase). It is **not**
wired onto `UserRow`'s Deactivate/Reactivate buttons or `ManufacturerRow`'s
Deactivate/Reactivate button yet — both currently fire immediately on click,
no confirmation at all. Closing that gap is part of this PR's deliverable
too ("the remaining destructive actions").

## Decision

### The general rule: bookkeeping vs. real history, checked up front — not discovered by a failed DELETE

Every relation in the SOP domain already uses `onDelete: Restrict` (ADR 0006
point 9), so a real Postgres `DELETE` already fails the instant *any*
dependent row exists — for every entity below except `TechPackRemark`
(nothing references a remark) and `User`/`ManufacturerMaster` (where it's
the whole point: every SOP relation to them is `Restrict` specifically so a
delete can't quietly orphan history).

That constraint alone isn't enough to build the feature on, though, for two
reasons this revision fixes:

1. **A Project could never be hard-deleted at all**, because its creator is
   always a `ProjectMember` row (ADR 0013's own backfill/create-time
   behavior) — the FK would fail on that row every time, even for a Project
   that never got a single Tech Pack. `ProjectMember`/`ProjectMemberHistory`
   are bookkeeping for this purpose, not history worth blocking a delete
   over, and have to be cleared out deliberately.
2. **Nobody should ever click Delete just to be told no.** A 409 after the
   fact is a backstop for races, not a UI design.

So, for each hard-deletable entity below, the table names explicitly:
*which child rows are bookkeeping* (removed, in the same transaction, as
part of the delete) *and which are real history* (any row present blocks
it). The service computes this up front and the API exposes it as a
`canDelete: boolean` on the entity's response, so the web app shows either
a Delete button or a Cancel/Deactivate button — never a Delete button that
back-end-409s. **The schema's own `onDelete: Restrict` stays in place as a
backstop only**: it catches the one thing an up-front check can't — a row
created in the gap between the GET that computed `canDelete` and this
DELETE call — and it catches an enumeration that's gone stale (a relation
added to the schema later and not added to some entity's bookkeeping/
history list here) by *failing closed*: an unlisted relation still blocks
the real `DELETE`, it just does so later and less helpfully than the
up-front check would have. A `P2003` becomes the same `409 ConflictError`
either way: "X has history and can't be deleted — cancel/deactivate it
instead." `P2025` (already gone) stays a 404, as everywhere else in this
codebase.

`TechPackRemark` doesn't fit this shape at all — nothing references a
remark, so there's no FK backstop possible, and the issue's own candidate
("within a short edit window") is really a *soft*-delete, not a hard one.
It gets its own rule, below the table.

### The entity table

| Entity | `canDelete` when (bookkeeping removed with it / real history that blocks) | Who | Else | SOP status |
|---|---|---|---|---|
| **Project** | zero `TechPack` rows exist, ever (even voided ones count as history). Bookkeeping cleared in the same transaction: `ProjectMember`, `ProjectMemberHistory`. (`ProtoRequest`/`ProtoWork` are unreachable without a `TechPack` existing first, so they need no separate check.) | PMO (project member) or ADMIN | **Cancel** (new, see below), **Reopen** once cancelled (ADMIN only, new, see below) | Extension |
| **TechPack** | zero `TechPackVersion` rows (nothing uploaded yet). No bookkeeping to clear — a zero-version TechPack has no other child rows. | any PRODUCT_DESIGNER project member, or ADMIN (same gate as creating one) | Void — existing field; new standalone **cancel** trigger (see below) | Extension (hard-delete and standalone cancel are new); void-*on-reject* itself is existing SOP §13 behavior |
| **TechPackVersion** | it's the *latest* version of its TechPack, and `TechPackRemark`/`TechPackConfirmation`/`TechPackApproval`/`ProtoRequest` are all empty for it. Bookkeeping cleared with it: its `Attachment` row(s), storage file(s) removed in the same operation. | the PRODUCT_DESIGNER project member who could've uploaded it, or ADMIN | stays forever once anything downstream exists | Extension |
| **TechPackRemark** | *not a hard delete* — see its own rule below | author only, within the edit window | stays forever outside the window | Extension |
| **Attachment** | never independently — removed only as bookkeeping alongside its owning `TechPackVersion`'s hard delete; no standalone "delete this one file" action exists today or is added here | — | — | Extension (n/a) |
| **ManufacturerMaster** (N6) | zero `ProtoRequest` rows ever reference it (`manufacturerId`) | PMO or ADMIN | Deactivate (existing), with edge cases below | Extension |
| **User** (N4) | zero rows across every history-bearing relation on `User` (full list in Consequences). Bookkeeping: `UserSession` (already `onDelete: Cascade`, no manual step needed). | ADMIN only (matches existing `/users` gate) | Deactivate (existing), with a new pre-check below | Extension |
| **ProjectMember** | n/a — removal already exists, untouched by this ADR (ADR 0013/0017, N7's unfinished-work guard) | — | — | n/a |
| **ProtoRequest** | never | — | No cancel action added in this PR either — see Alternatives | SOP §14 (can't disappear once it exists) |
| **ProtoWork** | never | — | Same as ProtoRequest | SOP §14 (via ProtoRequest) |
| **Notification** | never, not even by the recipient | — | Already has its own lifecycle action (mark read) | Extension (n/a) |

### Remarks: soft-delete, not hard (revised from the first draft)

A `TechPackRemark` has no FK pointing at it, so there's nothing for the
schema to police, and §13's own traceability concern (this is part of
Engineering's review record) means an outright silent gap is the wrong
shape even when nobody else has acted on it yet.

- `TechPackRemark` gains `deletedAt`/`deletedById` (nullable). Deleting
  **replaces the rendered body** with "Remark deleted by X at Y" — the row,
  its timestamp, and its author stay; only the text is gone. Same spirit as
  `TechPack`'s void fields: the fact that something happened here is never
  erasable, only its content.
- **Who**: the author only, **no ADMIN exemption** — removed from the first
  draft. Consistent with ADR 0009's reasoning even though a remark isn't a
  sign-off gate: admins don't get a special power to rewrite review history
  that the two parties actually having the review don't have themselves.
- **Window**: within 15 minutes of posting, **and** only if nothing has
  happened on that version since — no later `TechPackRemark`, no
  `TechPackConfirmation`, and no newer `TechPackVersion` uploaded to the
  TechPack. (A remark two minutes old that Engineering already replied to,
  or that a new version has already superseded, is already part of the
  record those depend on — deleting it would make the reply or the new
  version look like it came from nowhere.) Also blocked if the TechPack is
  voided (matches `canRemark`'s own existing gate).
- Once outside the window, or once something's happened since, it stays
  forever — for every role, including ADMIN.

### New: Project cancellation

Generalizing `TechPack`'s existing `voidedAt`/`voidedById`/`voidReason`
shape (per the issue's own instruction) rather than inventing a new pattern:

- `Project` gains `status: CANCELLED` (alongside `ACTIVE`/`COMPLETED`),
  `cancelReason: String`, `cancelledById: String (FK User, Restrict)`,
  `cancelledAt: DateTime`.
- **Who**: PMO (project member) or ADMIN — same gate as every other
  Project-lifecycle write (`canManageMembers`). This is a planning decision
  ("we're no longer pursuing this product"), not a sign-off adjudication
  Management/Engineering own, so ADR 0009's no-ADMIN-carve-out doesn't
  apply — ADMIN is a normal carve-in here, like project creation and
  membership. **Extension** — the SOP doesn't mention cancelling a Project
  at all.
- **Guard (revised)**: 409 if already `COMPLETED` or `CANCELLED`, **and**
  409 if the Project has any unconfirmed `ProtoRequest` (`confirmedAt ===
  null`) or any uncompleted `ProtoWork` (`status !== COMPLETED`) — naming
  every one, by code, in the error and in the UI's own pre-check, the same
  shape as N7's existing "reassign first" messages. The line this draws is
  deliberate: a Tech Pack still being designed or reviewed is purely
  internal and can be abandoned freely; a confirmed manufacturer order or
  active Proto Work is an external commitment (a PO's been issued, someone's
  doing the work) and has to be properly closed out first, not vanished out
  from under whoever's relying on it. Any still-open `TechPack` review
  (not yet approved, not voided) does **not** block cancellation and is
  **not** auto-voided by it either — it's simply left exactly as it is,
  frozen (see below), should anyone ever need to look at it again.
- No cascade: cancelling never touches a child row's own state. The
  Project's `CANCELLED` status is the single, prominent signal; nothing is
  synthetically voided to match it (see Alternatives).
- **Frozen, not hidden**: once `CANCELLED`, every Project-scoped write is
  blocked by a new `assertProjectActive` check alongside the existing
  `assertProjectVisible` — reads are untouched, so the Project stays fully
  visible, read-only, to everyone who could already see it. Rendered
  "Cancelled by X on Y — reason", same `.notice`-banner treatment
  `TechPackDetailPage` already gives a voided TechPack. **Delivered in two
  parts**: Phase 2 wired it into every Tech Pack write (create/upload
  version/remark/confirm/decide) and membership add/remove — the paths this
  ADR's own new actions are most directly entangled with. Phase 4 extended
  it to the rest of Stage 4/5 (assign manufacturer, upload PO, confirm
  Proto Request, assign/reconfirm/update/complete Proto Work) - a
  deliberately separate, later pass across files this ADR doesn't
  otherwise touch, reviewed on its own rather than mixed into the
  Project/TechPack cancel logic itself. In practice none of Phase 4's
  seven checks can actually fire: each only proceeds while its own Proto
  Request is unconfirmed or its own Proto Work isn't completed, and
  `cancelProject`'s own guard already refuses to cancel a Project with
  either - so a Project reachable by any of them can never be CANCELLED.
  Defense in depth, proven by tests that force the state directly in the
  database (bypassing the cancel endpoint) specifically to show the guard
  still catches it, the same way `assertNotLastActiveAdmin`'s own
  "defense in depth, not currently reachable" precedent is kept.
- **Disappears from tasks and the Work Queue** (Phase 4): every task-list
  query additionally excludes `project.status === CANCELLED` - the first
  code anywhere to filter on `Project.status` at all (`ProjectStatus.
  COMPLETED` is defined in the schema but nothing anywhere sets or checks
  it yet). Added by hand to each of `designerTasks`/`engineeringTasks` (via
  their shared `TechPackWhereInput` scope), `managementTasks` (stated
  directly - MANAGEMENT is see-all, so there's no existing project-id scope
  to piggyback on), and `projectRepository`'s own `findManyWithout*`
  functions behind `pmoTasks`/`adminTasks`. The Work Queue itself
  (`GET /proto-work`, and `pmoTasks`'s own `ASSIGN_MERCHANDISER`/
  `findManyQueued` check) needed no change: a QUEUED or otherwise-
  uncompleted Proto Work can never belong to a CANCELLED Project in the
  first place, for the same reason the Stage 4/5 write freeze above is
  unreachable - the cancel guard already requires every Proto Work
  completed first. Reopening undoes this automatically, since the filter
  reads `status` live on every request.
- Confirmed via `ConfirmDialog`, required reason entered in the dialog's own
  body (same shape as Management's Reject).
- New `NotificationType.PROJECT_CANCELLED`, recipients = every current
  `ProjectMember` of that Project (reusing `projectMemberIdsByRole` across
  every role present), actor excluded, ADMIN never a recipient — same shape
  as every existing notification (ADR 0014).
- **Deliberately out of scope**: cancelling an individual in-flight
  `ProtoRequest` or `ProtoWork` *without* cancelling the whole Project. See
  Alternatives — nothing today needs that narrower action, and the guard
  above means a Project can't be cancelled out from under one anyway.

### New: Project reopen (revised 2026-12-14)

A cancellation isn't always final — the product might get revived, or the
cancel itself might turn out to be a mistake. New `POST /projects/:id/reopen`
(reason required, via `ConfirmDialog`):

- `Project.status` → `ACTIVE`; `cancelReason`/`cancelledById`/`cancelledAt`
  are cleared back to `null` — those three columns mean "why/when/who
  cancelled the *currently* cancelled state", same as `TechPack`'s own void
  fields only meaning something while `voidedAt` is set, so once the
  Project isn't cancelled any more they go back to meaning nothing.
- **The cancellation itself is never lost**, even though the columns above
  are cleared: a new append-only `ProjectStatusHistory` table (one row per
  cancel *and* per reopen, `action: CANCELLED | REOPENED`, `reason`, `by`,
  `at`) gets a row from `cancelProject` and from this action both — the
  same "current-state columns + paired history table" shape this project
  has used since `ProjectMember`/`ProjectMemberHistory` (ADR 0013), applied
  here because a Project can be cancelled and reopened more than once, and
  each cycle's own reason has to survive the next one overwriting the
  current-state columns. **Extension** — the SOP has nothing to say about
  this either.
- **Who**: ADMIN only — narrower than cancel's own PMO-or-ADMIN gate,
  deliberately: undoing a cancellation is a correction/override, not a
  routine planning action, and this codebase already reserves that kind of
  authority to ADMIN alone elsewhere (e.g. the `ADD_PMO` safety net, ADR
  0017). A PMO who wants a Project back has to ask an admin, the same way
  they'd ask for any other administrative override.
- **Guard**: 409 unless `status === CANCELLED` — nothing to reopen from
  `ACTIVE` or `COMPLETED`. No other precondition: cancelling already
  required a clean state (no unconfirmed Proto Request, no uncompleted
  Proto Work) and nothing could have changed while frozen, so reopening is
  always safe once the status check passes.
- Unfreezes everything `assertProjectActive` was blocking — no special
  casing needed there, since that check already reads `status` live on
  every call; it simply stops throwing the moment `status` flips back.
  Same reasoning covers Phase 4's task/Work-Queue exclusion: the Project
  reappears in tasks automatically, because that filter is live too.
- New `NotificationType.PROJECT_REOPENED`, same recipients as
  `PROJECT_CANCELLED` (every current member, actor excluded, ADMIN never a
  recipient).

### New: standalone TechPack cancellation

Today, `TechPack.voidedAt` is only ever set as a side effect of Management
*rejecting* a version (`techPackDecisionService`) — there is no way to
abandon a Tech Pack that nobody has rejected, e.g. the Project itself is
being redirected and this particular design is no longer wanted, independent
of whether Engineering/Management ever weighed in.

- New `POST /tech-packs/:id/cancel` (reason required, via `ConfirmDialog`),
  writing the same `voidedAt`/`voidedById`/`voidReason` fields the reject
  flow already uses — **no `supersedesId`/successor is created** (that's
  reject's own behavior: a rejection implies "try again"; a cancellation
  implies "we're done trying"). `TechPackDetailPage`'s existing
  voided-banner rendering needs no change to display either kind — it
  already just reads the three fields.
- **Who**: PMO (project member) or ADMIN — same reasoning as Project
  cancellation. **Extension**.
- **Guard**: 409 if already voided, 409 if it already has an approved
  version (the `ProtoRequest` already exists — too late, matches every
  other `hasApprovedVersion` check in this codebase).

### N4: delete users

- Hard delete per the general rule above (ADMIN-only, matches existing
  `/users` gate). `canDelete` is `true` only for a user with zero rows
  across every history-bearing relation `schema.prisma` lists on `User` —
  in practice, almost never true past day one.
- **New pre-check before deactivation**: reuses N7's own precedent
  (`assertNotResponsibleForUnfinishedWork`, already built for Project-member
  removal in ADR 0017) but unscoped — system-wide, not one Project — since
  deactivation is a system-wide action. Concretely: `protoWorkRepository.
  findManyAssignedTo(targetUserId, null)` (passing `null` instead of a
  `projectIds` array, same function A1 already widened to accept one).
  If non-empty, 409 naming every uncompleted `ProtoWork` by code and
  telling the admin to reassign first — same message shape as N7's.
- This check only has teeth for MERCHANDISER, because that's the only role
  with an actual "one specific person is responsible for this specific
  unfinished thing" model anywhere in this codebase (`ProtoWork.
  assignedMerchandiserId`). ENGINEERING/PRODUCT_DESIGNER/FINANCE/MANAGEMENT
  have no equivalent assignment — any member of the right role can act on
  anything their role can see. **The PMO version of this same question
  (ADR 0017 point 5) is explicitly deferred to N8 (#40)**, and so is any
  equivalent "last active X on a Project with unfinished work" question for
  Engineering/Design/Finance/Management — N8's own broader invariant audit
  is where those get decided deliberately, table-first, rather than this PR
  inventing a bespoke rule per role piecemeal. The existing
  `assertNotLastActiveAdmin` (ADR 0011) is untouched.
- `ConfirmDialog` wired onto `UserRow`'s Deactivate button (currently fires
  immediately) — title states the consequence, same bar as every other
  dialog in this app. Reactivate stays a plain button (it's not
  destructive).

### N6: delete manufacturers

- Hard delete per the general rule above (PMO/ADMIN).
- Deactivation keeps its existing behavior, plus two edge cases the issue
  calls out explicitly:
  - Deactivated while assigned to an **unconfirmed** `ProtoRequest`: that
    Proto Request's Stage 4 panel shows a warning ("Manufacturer inactive —
    reassign"), and PMO gets a new task, `REASSIGN_MANUFACTURER`
    (reassignment pre-confirm is already allowed — `canAssignManufacturer`).
  - Deactivated while on a **confirmed** `ProtoRequest`/active `ProtoWork`:
    no warning, no task — the PO is already issued, work continues
    unchanged. The Proto Request/Work detail page shows an "inactive"
    badge next to the manufacturer's name only.
- `ConfirmDialog` wired onto `ManufacturerRow`'s Deactivate button (same gap
  as `UserRow`'s). Reactivate stays plain, same reasoning.

### N5: Manufacturer uniqueness + existing duplicates

- `ManufacturerMaster` gains two maintained columns, not a Postgres
  expression index — this schema already prefers explicit columns over
  functional-index cleverness (the `dbgenerated()` sequence codes are the
  one existing exception, and those exist for a different reason — an
  atomic counter, not normalization):
  - `nameKey: String @unique` — always `name.trim().toLowerCase()`, set by
    `manufacturerService` on every create/update.
  - `contactEmailKey: String? @unique` — same normalization, `null` when
    `contactEmail` isn't set (Postgres treats distinct `NULL`s as not equal,
    so any number of manufacturers with no contact email at all is fine).
- Enforced at the DB level (the unique index is the real backstop) *and* in
  `manufacturerService` first, so a collision 409s naming the existing
  manufacturer by name, rather than surfacing a raw constraint-violation
  message.
- **The migration itself checks for duplicates before adding the unique
  index**, grouping by the same normalized key, and fails loudly — printing
  every duplicate group it found, by name and id — rather than letting
  Postgres's own "could not create unique index" error (which doesn't name
  the offending rows) be the first anyone hears of it. This is the actual
  safety net; the one-off merge script (`apps/api/src/prisma/
  merge-duplicate-manufacturers.ts`, run manually, never part of CI) is what
  you run *in response* to that failure — it lists the same groups for
  review and, only once approved, merges each into its oldest
  (lowest-`createdAt`) member, repointing every other member's
  `ProtoRequest.manufacturerId` rows before deleting the now-unreferenced
  duplicates.
- **Confirmed live, 2026-12-13**: the dev database has zero
  `ManufacturerMaster` rows (`SELECT count(*) FROM manufacturer_masters` →
  0) — `seed.ts` seeds none, and N10 already reset the dev DB. The migration
  will apply cleanly with nothing to merge. The duplicate-check step in the
  migration, and the standalone script, both still ship, since this is
  about the migration being safe to run against *any* environment
  (including a future reseed from a real backup), not just this one.

## Consequences

- `schema.prisma`: `Project` gains 4 columns + `CANCELLED` status;
  `TechPackRemark` gains `deletedAt`/`deletedById`; `ManufacturerMaster`
  gains `nameKey`/`contactEmailKey` + 2 unique indexes; new
  `ProjectStatusHistory` model + `ProjectStatusHistoryAction` enum (the
  reopen feature's own append-only log). Four migrations (the manufacturer
  one includes the duplicate-check-and-fail-loudly step).
- `packages/shared-types`: `ProjectStatus` gains `CANCELLED`; `Project`
  gains `cancelReason`/`cancelledById`/`cancelledBy`/`cancelledAt`/
  `canDelete`; `TechPack`/`TechPackVersion`/`ManufacturerMaster`/
  `UserSummary` each gain `canDelete`; `TechPackRemark` gains
  `deletedAt`/`deletedById`/`deletedBy`; `NotificationType` gains
  `PROJECT_CANCELLED`/`PROJECT_REOPENED`; `TASK_TYPES` gains
  `REASSIGN_MANUFACTURER`; new `ReopenProjectRequest`.
- `apps/api/src/services/visibility.ts`: new `assertProjectActive`, called
  alongside `assertProjectVisible` by every Project-scoped write.
- `apps/api/src/services/projectService.ts`: `cancelProject` (with the
  open-ProtoRequest/ProtoWork guard, now also writing a
  `ProjectStatusHistory` row), new `reopenProject` (ADMIN only, clears the
  current cancel columns, writes its own `ProjectStatusHistory` row), new
  hard `deleteProject` (clears `ProjectMember`/`ProjectMemberHistory`
  bookkeeping in the same transaction), a `canDelete` computation for
  list/detail responses.
- `apps/api/src/services/techPackService.ts`: `cancelTechPack` (new,
  standalone), new hard `deleteTechPack`, new hard `deleteTechPackVersion`
  (clears its `Attachment` row(s) and storage file(s) first).
- `apps/api/src/services/techPackReviewService.ts`: new `deleteRemark`
  (soft-delete: sets `deletedAt`/`deletedById`, clears no other state),
  with the 15-minute-and-nothing-since window check.
- `apps/api/src/services/userManagementService.ts`: new hard `deleteUser`
  (checks every history-bearing relation on `User` up front); `deactivateUser`
  gains the unfinished-ProtoWork pre-check.
- `apps/api/src/services/manufacturerService.ts`: new hard
  `deleteManufacturer`; `createManufacturer`/`updateManufacturer` maintain
  `nameKey`/`contactEmailKey` and pre-check for a friendly 409.
- `apps/api/src/services/taskService.ts` and `protoWorkService.ts`
  (Work Queue): every scoped query additionally excludes
  `project.status === CANCELLED` — the first code anywhere to check
  `Project.status` at all.
- `apps/api/src/services/notificationService.ts`: new
  `notifyProjectCancelled`/`notifyProjectReopened`.
- New routes: `DELETE /projects/:id`, `POST /projects/:id/cancel`,
  `POST /projects/:id/reopen`, `DELETE /tech-packs/:id`,
  `POST /tech-packs/:id/cancel`, `DELETE /tech-packs/:id/versions/:versionNumber`,
  `DELETE /tech-packs/:id/versions/:versionNumber/remarks/:remarkId`,
  `DELETE /manufacturers/:id`, `DELETE /users/:id`.
- `apps/web`: `ConfirmDialog` wired onto `UserRow`/`ManufacturerRow`
  deactivate buttons; Delete-or-Cancel/Deactivate/Reopen buttons added to
  `ProjectDetailPage`, `TechPackDetailPage`, the version list, remark list,
  `UsersPage`, `ManufacturersPage`, each driven by the API's own
  `canDelete` flag (never a Delete button offered speculatively) and each
  behind its own `sopPermissions.ts` predicate and `ConfirmDialog`. Reopen
  shown to ADMIN only.
- A new one-off script for N5, run once, not part of CI.
- **Interim fix, ahead of full N5** (found 2026-12-14 while reviewing
  Phase 2): `createManufacturer` had no handling at all for a `nameKey`/
  `contactEmailKey` collision — the unique index this ADR's Phase 1 added
  would 500 a duplicate create via a raw, uncaught `P2002`, not 409 it.
  Phase 3 (below) fixes this immediately, ahead of N5's own friendly,
  existing-manufacturer-naming version of the same 409 - a bare "already
  exists" is still correct, just less helpful than N5's final version will
  be, and shipping *no* fix until N5 lands would leave a real 500 in
  production in the meantime.

## Alternatives considered

- **Let the real `DELETE`'s `onDelete: Restrict` failure be the primary
  check**, as the first draft proposed, rather than an up-front
  bookkeeping/history list per entity. Rejected on review — it can never
  succeed for `Project` (the creator's own `ProjectMember` row always
  exists), and it means offering a Delete button that 409s for anything
  with history, which nobody should see happen. Kept only as a backstop for
  races and for a bookkeeping/history list that's gone stale — see the
  general rule.
- **Cascade-void a cancelled Project's children automatically** (void every
  non-voided TechPack, etc.). Rejected — a cancelled Project's history
  should read exactly as it happened; synthetically voiding things nobody
  actually voided manufactures a false audit trail. The Project's own
  `CANCELLED` status is shown prominently on the detail page regardless, so
  nobody mistakes an abandoned Project for one still moving forward.
- **Let ProtoRequest/ProtoWork be cancelled too**, symmetric with Project/
  TechPack. Rejected for this PR — nothing today asks to abandon a specific
  confirmed Proto Request or Proto Work independent of its Project being
  cancelled, SOP §14 is explicit that Finance's accounts-payable trail
  through these can't disappear, and the Project-cancel guard above already
  means a Project can't be cancelled while either is still open — so the
  question of "cancel just the ProtoRequest, keep the Project going" simply
  doesn't arise from anything this ADR needs to support. If a real need for
  it shows up, it's a narrower follow-up ADR.
- **Build N4's "responsible for unfinished work" check per-role** (a bespoke
  rule for PRODUCT_DESIGNER/ENGINEERING/etc., not just MERCHANDISER).
  Rejected — none of those roles have an actual assignment model to check
  against; inventing one here, ahead of N8's deliberate table-first audit,
  risks getting the invariant wrong in a way nobody reviews as a whole.
  Mirrors exactly why ADR 0017 point 5 deferred the PMO version of this
  question to N8 rather than building it inline.
- **Require a reason on User/Manufacturer deactivation too**, matching the
  "required reason" bar this ADR sets for cancel/void. Rejected — neither
  N4 nor N6 ask for one, deactivation already exists and isn't being
  redesigned here, and "deactivated" already reads fine on its own (it's a
  master-data/account state, not a process outcome being explained).
- **Exempt ADMIN from the remark deletion window**, as the first draft
  proposed. Rejected on review — remarks are part of §13's review record,
  and ADR 0009's reasoning (no special sign-off power for ADMIN) extends
  naturally to "no special power to rewrite review history" even though
  deleting a remark isn't itself a sign-off gate.
