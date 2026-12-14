# 0019: Invariant audit — every "someone is responsible" pointer

## Status

**Proposed, 2026-12-14 (N8, #40, PR 4b) — revised 2026-12-14 after review,
still a draft.** The entity table was approved as-is; this revision changes
only the **Deactivate** rule's mechanics (default-block-with-an-explicit-
ADMIN-override, not a flat, unconditional block) and adds four things the
review asked for: the override's own safety-net behavior, a Finance task,
a structured-error requirement, and a forward-looking note for Slice C/D.
Nothing in this ADR is implemented yet — Phase 0 (this document) lands
first, on its own, before any of the phases in Consequences begin.

## Context

See the original Context section below (unchanged) for why this audit
exists and which checks already ship today. This revision's own context is
narrower: the first draft proposed a flat, unconditional **block** on
deactivating the last PMO/Product Designer/Engineering member or the last
Management user, mirroring `assertNotLastActiveAdmin`'s shape exactly.
Review raised a real problem with that: **deactivation is also this
system's only way to lock out a departed employee's account**, immediately
and unconditionally (ADR 0012 — it revokes every session). A flat block
would mean an admin cannot deactivate someone who quit yesterday until
*after* finding and fixing every Project they were propping up — a
security control (revoke access now) held hostage by a workflow control
(don't orphan a Project). **Security wins that tradeoff.** Remove-from-Team
and change-role stay hard blocks without exception — neither of those is a
security-sensitive action (removing someone from one Project's roster, or
changing their role, doesn't itself grant or revoke any access the way
deactivation does), so there's no equivalent urgency argument for them.

## Decision

### The table (approved; Deactivate's rule text updated below)

The full entity table from the original draft stands as approved — see
"Appendix: the approved table" at the bottom of this document for the
unchanged rows (1's Remove-from-Team/Change-role, 2/3/4's Remove-from-Team,
5, 6, the zero-Merchandiser-members note). **Every row whose action is
"Deactivate user"** (rows 1, 2, 3, 4, 7) is revised from a flat **block** to
**block by default, with an explicit ADMIN override** — detailed below.
**Row 7's "Delete user" stays a flat, unconditional block, with no
override** — a hard delete is irreversible and admits no safety-net state
to create afterward the way deactivation does; "deactivate instead" is
always the available escape hatch for a last-Management account, same as
every other `canDelete`-gated entity in this codebase already works.

### Deactivation: block by default, "Deactivate anyway" as an explicit ADMIN override

`POST /users/:id/deactivate` gains an optional body field, `force?:
boolean`.

1. **Without `force` (the default, and every existing caller's current
   behavior)**: unchanged from the approved table. If the target is the
   last active PMO/Product Designer/Engineering member of one or more
   `ACTIVE` Projects that still need that role, or the last active
   Management user system-wide, or the assigned Merchandiser on an
   uncompleted Proto Work — 409, **structured** (point 4, below), naming
   every one.
2. **Web**: that 409's structured payload feeds a *second* `ConfirmDialog`
   — "Deactivate {name} anyway? This will: [the exact consequence list the
   server just returned, one line per item, each a real link]" — shown only
   once the first attempt has actually been refused, never offered
   speculatively (same "don't show a button that would just 409" principle
   every other `canDelete`/`canX` gate in this codebase already follows;
   the difference here is the gate is discovered by trying, since it's
   conditional on *other users'* state, not a flag already sitting on this
   row). Confirming re-submits the same request with `force: true`.
3. **With `force: true`**: the server **recomputes the consequence list
   itself** — it never trusts whatever the client echoes back — and, if
   still non-empty, does the following **in one transaction**, then
   deactivates:
   - **Assigned Merchandiser, each uncompleted Proto Work**: write a
     `ProtoWorkAssignmentHistory` row (`action: UNASSIGNED`, `by`: the
     acting ADMIN, `at`: now) — the assignment's own history survives even
     though the current-state columns don't — then clear
     `assignedMerchandiserId/At/By` back to `null` and set `status` back to
     `QUEUED`. This is the exact state a fresh, never-assigned Proto Work
     is in, so every existing mechanism picks it back up with **no new
     code**: `pmoTasks`'s existing `ASSIGN_MERCHANDISER` (from
     `findManyQueued`) reappears for that Project's PMO members
     automatically. New: `notificationService.notifyProtoWorkReassignmentNeeded`
     (Project's PMO members, same `projectMemberIdsByRole` shape every
     other PMO-facing notification already uses) — a task reappearing
     silently is not enough signal for something this disruptive; the PMO
     explicitly needs to be told *why* a Proto Work they thought was handled
     just came back.
   - **Last PMO / last Product Designer**: **no new state to write at
     all.** `ADD_PMO` and `ADD_PRODUCT_DESIGNER` are already computed live
     from current membership + `isActive`, every request — the moment this
     user's `isActive` flips to `false`, both tasks start appearing on
     their own, the same way they already do for any other way a Project
     loses its last one of either role. This is exactly why those two
     tasks already existed as "the safety net, not the primary mechanism"
     (ADR 0017 point 7) — this override is the first time that safety net
     is the *only* net, and it turns out to already be sufwide enough.
   - **Last Engineering member**: same "no new state" reasoning, but the
     live-computed task is new — `ADD_ENGINEER` (point 1 of this revision).
     Visible to **both** that Project's active PMO members *and* ADMIN
     (unlike `ADD_PRODUCT_DESIGNER`, PMO-only, or `ADD_PMO`,
     ADMIN-only) — Engineering's gap has no admin carve-in on confirm
     itself (row 4's own severity reasoning), so ADMIN needs direct
     visibility into which Projects are stuck, not just a PMO's.
   - **Last Management user, system-wide**: same "no new state" reasoning;
     the live-computed task is new — a single, un-Project-scoped ADMIN
     task, "No active Management user — Tech Pack approvals are blocked,"
     present exactly while `countActiveManagementUsers() === 0` and gone
     the instant one is reactivated or created. (`Task.projectId`/
     `projectCode` become optional in `shared-types` to let this one task
     exist without a Project to point at — see Consequences.)
   - **Audit row, always, whenever `force: true` actually overrode
     something** (not written at all on an ordinary, non-conflicting
     deactivation): new `ForcedDeactivation` — `userId` (who was
     deactivated), `deactivatedById` (the ADMIN), `deactivatedAt`, and
     `consequences` (the same rendered summary the 409/ConfirmDialog
     showed, stored as text — this is a point-in-time record of what was
     true at the moment of the override, not a live-joined view, so it
     keeps reading correctly even after every Project named in it is later
     fixed). No reason field — consistent with ADR 0018's own "Require a
     reason on User/Manufacturer deactivation too... Rejected" call, which
     applies just as much to the override as to the base action; the
     consequence list itself *is* the record of what happened, and ADMIN
     already had to read and confirm it.
4. Every one of the state changes above (Proto Work reset + history row +
   notification + audit row + the deactivation itself) happens in the
   **same transaction** — this is explicitly a single atomic operation, not
   "deactivate, then best-effort clean up after."

### Point 2: Row 8 revision — a Finance task, not a block

Still **allowed**, as approved — no block, no override needed since there's
nothing to override. New: `taskService.pmoTasks` gains `ADD_FINANCE_MEMBER`
— fires for a Project with a Proto Request that has a manufacturer assigned
and no PO yet (the same condition `financeTasks`' own `UPLOAD_PO` already
uses, read from the PMO's side) **and** zero active `FINANCE` members on
that Project. Same shape as `ADD_PRODUCT_DESIGNER` exactly — PMO-scoped,
live-computed, no state to write, no override to design, since nothing
about Finance membership was ever going to be blocked in the first place.

### Point 3: a forward note for Slice C/D

**Slice C (Stage 6, Quality Order — dual PMO + Product Developer sign-off)
and Slice D (sample review, not yet scoped in detail) both widen what
"the Product Designer is responsible for" means on a Project** — row 3's
condition (`!hasApprovedVersion` on a non-voided Tech Pack) is Slice A/B's
whole picture of Product Designer's ongoing responsibility, not the final
one. **Whichever of those slices lands first must revisit row 3's condition
explicitly** before merging — not silently inherit a now-incomplete
definition of "does this Project still need a Designer." Noted here so it
isn't rediscovered the hard way; no action in *this* PR.

### Point 4: every blocked response is structured, not just a sentence

Today, a 409 like N7's ("...uncompleted Proto Work (PW-000001, PW-000002).
Reassign...") is a flat string — the web app renders `error.message` as
plain text in the `ConfirmDialog`'s error slot, with nothing to link.
That's no longer good enough once "Deactivate anyway" needs to show the
*exact same list* as a set of real links the admin can actually open before
confirming an override blind.

- `services/errors.ts`'s `ConflictError` gains an optional second
  constructor argument, a small structured payload:
  `projects?: { id: string; code: string; name: string }[]` and/or
  `protoWorks?: { id: string; code: string }[]` (whichever the specific
  block is actually naming — never both at once in practice, but both are
  valid shapes since row 1's Proto-Work-shaped block and rows 2/3/4/7's
  Project-shaped ones are different kinds of list).
- `app.ts`'s error handler spreads whichever payload is present into the
  JSON body alongside the existing `error` string: `{ error, projects }` or
  `{ error, protoWorks }` — additive, so every existing caller that only
  reads `error` keeps working unchanged.
- **Every** guard in this ADR constructs its `ConflictError` this way, not
  just the new ones — including the two *existing* ones this revision
  touches anyway (N7's `assertNotResponsibleForUnfinishedWork`, in both
  `projectService` and `userManagementService`), so "every blocked
  response" is actually every one, not every new one.
- `packages/shared-types`: a small `BlockedActionError` shape documenting
  the `{ error, projects? , protoWorks? }` envelope; `ApiError` (web)
  parses it the same way it already parses `{ error }`, exposing the extra
  arrays when present so `ConfirmDialog`'s error slot (and the new
  "Deactivate anyway" dialog) can render `<Link>`s per item instead of
  (or alongside) the message text.

## Consequences (once approved — not built by this ADR; phased in the PR that follows)

- **Schema**: new `ProtoWorkAssignmentHistory` (`protoWorkId`,
  `merchandiserId`, `action: ASSIGNED | UNASSIGNED`, `by`, `at`;
  `onDelete: Restrict`, same convention as every other history table) —
  retrofitted onto `protoWorkService.assignMerchandiser`'s existing happy
  path too (writes `ASSIGNED` there), not just the new forced-unassign
  path, so the trail has no gap where the first assignment event is
  missing. New `ForcedDeactivation` (`userId`, `deactivatedById`,
  `deactivatedAt`, `consequences: String`; both FKs `onDelete: Restrict`).
  No schema change for any new task type — all three (`ADD_ENGINEER`,
  `ADD_FINANCE_MEMBER`, the Management-unavailable task) are live-computed,
  never stored, per ADR 0014's own standing rule.
- `packages/shared-types`: `TASK_TYPES` gains `ADD_ENGINEER`,
  `ADD_FINANCE_MEMBER`, and a new type for the Management-unavailable task
  (name TBD at implementation — e.g. `MANAGEMENT_UNAVAILABLE`). `Task.projectId`/
  `projectCode` become optional (point 3 above's schema note) — the one
  task type that omits them is documented inline as the only exception.
  New `BlockedActionError` shape (point 4).
- `services/userManagementService.ts`: `deactivateUser` gains the `force`
  parameter and the full recompute-then-override transaction; the
  Merchandiser/PMO/Designer/Engineer/Management consequence computation is
  one shared function (used both to build the default 409 and, under
  `force`, to decide what to atomically fix) so the two paths can never
  drift apart. `assertNotLastActiveAdmin`-equivalent widens to also cover
  `MANAGEMENT` (row 7). `changeRole` gains the same Merchandiser/PMO/
  Designer/Engineer/Management checks (no override concept there at all —
  change-role stays a flat block, per this revision's own opening
  paragraph). `deleteUser`'s Management check stays a flat block, no
  `force`.
- `services/projectService.ts`: `removeMember` gains the generalized
  Project-scoped last-active-role check for Product Designer/Engineering,
  alongside the existing PMO one — flat block, no override, per the same
  reasoning.
- `services/protoWorkService.ts`: `assignMerchandiser` writes the new
  `ProtoWorkAssignmentHistory` row (retrofit, above).
- `services/taskService.ts`: new `findManyWithoutActiveEngineer` (PMO- and
  ADMIN-scoped, both call it), `findManyNeedingFinanceMember` (PMO-scoped),
  and a single `countActiveManagementUsers() === 0` check in `adminTasks`.
- `services/notificationService.ts`: new `notifyProtoWorkReassignmentNeeded`.
- `services/errors.ts`, `app.ts`: point 4's structured-payload plumbing.
- Web: the two-step "Deactivate" → (409) → "Deactivate anyway" `ConfirmDialog`
  flow on `UserRow`; `ApiError`/error rendering widens to show linked
  consequences wherever a `BlockedActionError` payload is present —
  including the *existing* N7 "reassign first" message, which gains real
  Proto Work links as a side effect of point 4, not a new feature of its
  own.
- Every rule in the table — default-block, the override's own safety-net
  transitions, and the three allowed rows that stay unblocked — gets its
  own API test, per the issue's original deliverable. Screenshots against
  `kyvera_smoke` for every new/changed screen at desktop and ~400px width,
  per this project's own standing UI-verification rule.

## Alternatives considered

*(the four alternatives from the original draft stand unchanged — see
"Appendix: the approved table" below for the full original Alternatives
section — plus:)*

- **Keep deactivation a flat, unconditional block, same as remove-from-Team
  and change-role** — this revision's starting point, rejected on review:
  a departed employee's account must be lockable *now*, not gated behind
  finding and fixing every Project they were propping up first. Security
  (revoke access immediately) outranks workflow tidiness (never leave a
  Project without a PMO) when the two actually conflict — they don't for
  remove-from-Team or change-role, which don't revoke any access of their
  own, so only deactivation needed this escape hatch.
- **Let `force: true` skip the audit row** (treat it as implied by the
  ConfirmDialog having been shown) — rejected: the whole point of recording
  *who* overrode *what* is to make an override legible after the fact, not
  just at the moment someone clicked through a dialog nobody else will ever
  see again. The row costs nothing and answers "why does this Project have
  no PMO" months later without anyone having to remember.
- **Also let `force` apply to Delete** (row 7, "delete the last Management
  account anyway") — rejected per this revision's own opening paragraph:
  delete is irreversible and leaves nothing to create a safety net out of
  afterward; "deactivate instead," already the standing redirect for every
  other blocked hard-delete in this codebase, is the correct answer here
  too, not a second override mechanism.
- **Trust the client-supplied consequence list on the `force: true`
  request**, instead of recomputing server-side — rejected: state can
  change between the 409 that showed the list and the confirm click (a
  second admin fixes one of the Projects in the meantime); recomputing is
  one extra query against data already being read for the transaction
  anyway, and trusting client input for what gets written to an audit row
  is the wrong default regardless.
- **One generic `{ error, details: Record<string, unknown> }` envelope**
  instead of named optional fields (`projects`/`protoWorks`) — rejected for
  the same reason the original draft rejected a generic rules-engine
  dispatcher: a named, typed field the web app's `ApiError` can actually
  type-check against is worth more than one flexible bag every caller has
  to re-interpret.

---

## Appendix: the approved table (original draft, unchanged except Deactivate's rule text above)

*(Rows 1/2/3/4's Remove-from-Team, 1/2/3/4/6's Delete-user, 5, 6's
Deactivate/change-role/delete (unaffected — Admin's own check was already
this shape), 8, the zero-Merchandiser note, and the original Alternatives
section are unchanged from the first draft. Reproduced here for a single
source of truth; the **Deactivate** rows for pointers 1, 2, 3, 4, and 7 are
superseded by the "Deactivation: block by default..." section above — read
that version, not the "Block"/"Block, unconditional" text still shown in
this appendix's table, which is kept only so the Why/already-enforced
columns for those rows aren't lost.)*

| # | Responsible pointer | Action | Rule (superseded for Deactivate rows — see above) | Why | Already enforced? Where |
|---|---|---|---|---|---|
| 1 | Assigned Merchandiser on an uncompleted Proto Work | Remove from Team | **Block** | ProtoWork would have nobody who can act on it | **Enforced** — `projectService.assertNotResponsibleForUnfinishedWork` |
| 1 | Assigned Merchandiser | Deactivate | *(superseded — default-block-with-override)* | Same reason, system-wide | *(revised)* |
| 1 | Assigned Merchandiser | Change role away from MERCHANDISER | **Block** | Route gate is MERCHANDISER-only, no ADMIN carve-in — role change silently strands the Proto Work | **Gap** |
| 1 | Assigned Merchandiser | Delete user | n/a | `protoWorkAssignedTo` already makes `hasHistory` true | Already impossible |
| 1 | Assigned Merchandiser | Cancel Project | n/a | `cancelProject` already refuses while any Proto Work is uncompleted | Enforced, transitively |
| 2 | Last active PMO member of a Project | Remove from Team | **Block** | ADR 0017 point 4 | **Enforced** |
| 2 | Last active PMO | Deactivate | *(superseded)* | ADR 0017 point 5, deferred here | *(revised)* |
| 2 | Last active PMO | Change role away from PMO | **Block** | ADR 0017 point 5, deferred here | **Gap** |
| 2 | Last active PMO | Delete user | n/a | `projectMemberships` already makes `hasHistory` true | Already impossible |
| 3 | Last active PRODUCT_DESIGNER, active Tech Pack | Remove from Team | **Block** | Only active owner leaves while it's still their job | **Gap** |
| 3 | Same | Deactivate | *(superseded)* | Same shape as PMO | *(revised)* |
| 3 | Same | Change role away | **Block** | Same shape as PMO | **Gap** |
| 3 | Same | Delete user | n/a | `techPacksCreated`/`techPackVersionsUploaded` already block it | Already impossible |
| 4 | Last active ENGINEERING, unconfirmed version | Remove from Team | **Block** | Most urgent row — confirm has no ADMIN carve-in at all | **Gap** |
| 4 | Same | Deactivate | *(superseded)* | Same reasoning | *(revised)* |
| 4 | Same | Change role away | **Block** | Same reasoning | **Gap** |
| 4 | Same | Delete user | n/a | `techPackConfirmations` already blocks it | Already impossible |
| 5 | Manufacturer, unconfirmed Proto Request | Deactivate | **Allowed** | ADR 0018 N6 — warning + REASSIGN_MANUFACTURER task | Enforced, by design |
| 5 | Manufacturer, confirmed Proto Request | Deactivate | **Allowed** | ADR 0018 N6 — badge only | Enforced, by design |
| 5 | Manufacturer, any | Delete | **Block** | `canDelete` requires zero ProtoRequest references | Enforced |
| — | Zero Merchandiser members on a Project | — | **Allowed**, with guidance | ADR 0015's own deliberate choice | Already correct, by design |
| 6 | Last active ADMIN, system-wide | Deactivate/role-change/delete | **Block** | ADR 0011 — unaffected by this revision (no override exists for Admin either) | Enforced |
| 7 | Last active MANAGEMENT user, system-wide | Deactivate | *(superseded)* | decide has no ADMIN carve-in — same severity as row 4, company-wide | *(revised)* |
| 7 | Same | Change role away | **Block** | Same reasoning | **Gap** |
| 7 | Same | Delete user | **Block, no override** | Irreversible, nothing to create a safety net out of afterward | **Gap** |
| 8 | Last active FINANCE on a Project with an unpaid Proto Request | Remove/deactivate/role-change | **Allowed** — see point 2 above for the new task | ADMIN carve-in exists on the route; single-party operational action | No gap worth closing beyond the new task |

### Original Alternatives (unchanged)

- **Build each gap inline, in the PR that happened to touch it** — rejected
  for the reason both ADR 0017 and ADR 0018 themselves gave when deferring
  this question here: deciding block-vs-reassign-vs-allow across every
  pointer together, once, beats doing it piecemeal per role.
- **Block Product Designer/Engineering/Finance removal unconditionally**
  (any time last, regardless of Tech Pack/Proto Request state) — rejected
  as needlessly strict; conditioning on real pending state keeps the check
  meaningful.
- **Treat Finance (row 8) the same as Product Designer/Engineering
  (block)** — rejected: a one-shot administrative step with a working
  ADMIN fallback isn't an ongoing named responsibility.
- **Exempt ADMIN from the Management/Engineering-adjacent checks** —
  rejected per ADR 0017 point 4's own precedent and its explicit rebuttal
  of this exact argument.
- **A single generic `assertResponsibilityPreserved(entity, role, action)`
  dispatcher** — rejected in favor of this codebase's existing precedent of
  small, named, readable functions next to their caller.
