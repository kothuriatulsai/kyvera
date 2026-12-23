# 0020 — Quality Order (Stage 6) and Shipping ID

## Status

Accepted and implemented, 2026-12-23 (Slice C). **Revised same day**, before
any code was written, after review raised five issues with the first draft
(lost data on rejection, a missing FAIL/rework path, an ownership gap once
a Proto Work completes, no room for the Bulk cycle, and an underspecified
"shipped" meaning). Phase 0 (this document) landed on its own first, per
the precedent ADR 0019 set. **Phase 1 (API) is merged** (PR #53): the data
model, QA resource master, the Quality Order status machine/rework loop/
dual sign-off, Shipping, the point 4 ownership fix and its ADR 0019 row 1
amendment, and the point 4a amendment to ADR 0018's cancel guard. The migration backfill (section 2's
own paragraph, below) was found missing from that PR after merge - a live
`PW-000001` with no `QualityOrder` confirmed the gap was real, not
theoretical - and landed as its own immediate follow-up fix, on a fresh
branch off the merged `main`. **Phase 2 (web UI + e2e) is merged** (PR #55):
every Stage 6 page/control, the ProtoWork->QualityOrder cross-link, and the
Playwright smoke test extended through a full Stage 3->6 happy path
(QA resource creation, assign/inspect/submit, dual sign-off, Shipping
completion, and the second-Merchandiser read-only check one stage further
than before). Slice C is complete.

## Context

Slice A (ADR 0006/0007/0008/0009/0013) covers SOP Stages 1-3. Slice B (ADR
0015/0017) covers Stage 4 (manufacturer/PO/confirm) and Stage 5 (Proto Work
execution and completion). Slice C is the SOP's Stage 6 (§10, steps 25-29):
once a Proto Work completes, the system auto-creates a Quality Order; a
Merchandiser assigns a third-party QA resource, enters inspection results,
and submits the Quality Order for dual sign-off by the Product Developer and
PMO; once approved, a Shipping ID is auto-created and the Merchandiser adds
courier/tracking/expected-delivery details. Stage 7 (Sample Review, §11) is
Slice D's and is not modeled here.

**NiTISI confirmed, 2026-12-23: "Product Developer" (SOP §10 step 27, §13)
is the existing `PRODUCT_DESIGNER` role - not a new role.** Open question 1
in `nitisi-ops-sop-v1.md` is marked answered.

## Decision

### 1. `QaResourceMaster`

Unchanged from the first draft: mirrors `ManufacturerMaster` field-for-field
(no `code`, `nameKey`/`contactEmailKey` unique from day one, no merge
script needed - zero existing rows). `GET/POST/PATCH /qa-resources`,
`.../deactivate`, `.../reactivate`, `DELETE` stay PMO/ADMIN-only. A second,
narrow `GET /qa-resources/candidates` (id/name/isActive only, ADR 0013
point 6's shape) is also open to `MERCHANDISER`, since the assigner here
(the Merchandiser, step 25) isn't PMO the way the manufacturer's assigner
is. `canDelete` true only when zero `QualityOrder` rows reference it
(point 6, unchanged).

### 2. `QualityOrder` - status, the rework loop, and never losing data

**Explicit status, not inferred from which nullable fields are set** -
`QualityOrderStatus { AWAITING_QA, INSPECTED, SUBMITTED, REWORK, APPROVED }`.
This is a deliberate departure from ADR 0006's own "nullable fields, not a
status enum" convention (TechPack/ProtoRequest both avoid one) - it's the
right call *here* specifically because, unlike those two, this entity has a
**loop** (REWORK back to an inspection step), not a strict forward sequence,
and loops are exactly what a derived-from-nullable-fields state can't
express cleanly once the same field (`inspectionResult`) gets written more
than once across the entity's life. The nullable-fields-plus-timestamps
shape is kept everywhere *within* a status for the same reason as ever (who
did each step, when); only the top-level phase gets its own column.

**One row per completed Proto Work** (point 4 below widens this), code
`QO-`, created inside `protoWorkService.completeProtoWork`'s own
transaction at `AWAITING_QA`, `qaResourceId` null.

**Migration backfill**: every `ProtoWork` that is already `COMPLETED` as of
this migration (Slice B shipped and merged before this one; completed work
already exists in both the dev and any real database) gets a `QualityOrder`
row created for it if it doesn't have one yet - `AWAITING_QA`,
`qaResourceId` null, `assignedMerchandiserId` copied from that `ProtoWork`'s
own `assignedMerchandiserId`. Without this, a `ProtoWork` completed before
this migration runs would never get Stage 6's auto-create (that only fires
from `completeProtoWork`, a service call, not from the row's state), and
would sit stranded at the end of Stage 5 forever. Same "one-time backfill
inside the migration that introduces the new table" shape ADR 0013 used for
`ProjectMember` - unlike ADR 0018's Manufacturer-uniqueness migration
(point 5 there explicitly skipped a backfill because there was nothing to
backfill), there unambiguously *is* existing data here to account for.

**`QualityOrder.currentRound: Int @default(1)`.** A "round" is one
inspect-(submit)-decide attempt. It only advances when a round closes into
`REWORK` (point 2b); it never advances on approval, since `APPROVED` is
terminal.

**Per-round fields on the live row** (reset at the `REWORK` boundary, see
2b): `qaResourceId/AssignedAt/AssignedById` (step 25 - **not** reset at the
`REWORK` boundary, see below); `inspectionResult` (new enum
`QaInspectionResult { PASS, FAIL }`), `inspectionNotes?`,
`inspectionEnteredAt/ById` (step 26); `submittedAt/ById` (step 27);
`productDesignerDecision/DecidedAt/ById/Notes` and
`pmoDecision/DecidedAt/ById/Notes` (both reusing `ApprovalDecision`,
`APPROVED | REJECTED`, same reuse ADR 0006's Consequences already
anticipated). `completedAt` is set, terminal, the instant both decisions
read `APPROVED` - in the same transaction that creates `Shipping`.

**Inspection report attachments reuse `Attachment`, not a new table** - a
third nullable owner column, `qualityOrderId` (**not** `@unique`: many
files, many rounds, can point at one Quality Order), plus
`qualityOrderRound: Int?` so a file is attributable to the exact round it
was taken during without ever being moved or duplicated once a round
closes. Uploaded as part of the same multipart request as "enter inspection
result" (outcome + notes + files in one call), the same shape Tech Pack's
version+attachment upload already uses. `GET /attachments/:id/download`
gains a third visibility branch, layer-A-only like the PO branch (ADR
0015).

#### 2a. The hard rule (§13) stays structurally enforced

> "A prototype must not be shipped until the Quality Order has been
> submitted and the required Product Developer and PMO confirmation has
> been obtained."

`Shipping` cannot exist until `QualityOrder.completedAt` is set, which only
happens once both decisions read `APPROVED` - no runtime guard to forget,
the same "unreachable by construction" shape ADR 0018 used for Project
cancellation. **FAIL cannot be submitted, also enforced structurally, not
by a check inside `submit`**: `submit` only succeeds from `INSPECTED`, and
a `FAIL` result transitions straight to `REWORK` (2b) without ever passing
through `INSPECTED` - there is no `submit`-time FAIL check needed because
there is no reachable state for `submit` to be called from with a `FAIL`
on the row.

#### 2b. Rework (**SOP silent - assumed, pending NiTISI confirmation**)

§13 says nothing about a failed inspection or a rejected Quality Order -
every rule in this subsection is this ADR's own judgment call, flagged here
exactly as such, the same way every other SOP-silent extension in this
project is flagged (ADR 0017/0018's own convention).

**Assumed behavior**: a `FAIL` inspection result, *or* a `REJECTED`
decision by either `PRODUCT_DESIGNER` or `PMO` after a `PASS` was
submitted, both move the Quality Order to `REWORK`. From `REWORK`, the
assigned Merchandiser posts chat updates (new `QualityOrderUpdate` table,
same shape as `ProtoWorkUpdate`) and sets/updates an expected
re-inspection date (`reworkExpectedReinspectionDate`, `@db.Date`, future-only
per the existing business-timezone rule, ADR 0015 U4 - reused, not
reimplemented). Re-inspection (same or a reassigned QA resource) re-enters
an inspection result, which exits `REWORK` back to `INSPECTED` (PASS) or
right back into `REWORK` (another FAIL) - **under the same `QO-` code**,
unlike a rejected Tech Pack (which gets void-and-a-new-number). This is a
deliberate departure from the Tech Pack precedent, not an oversight: §12
names exactly one Quality Order creation point ("after Proto Work
completion"), with no "a new one on rejection" clause the way §13 gives
Tech Pack rejection explicitly; the thing being redone is the *same*
inspection of the *same* prototype, not a new document worth a new number.

**Nothing is lost on this transition - the whole point of this revision.**
The instant a round closes into `REWORK` (whichever of the two triggers
fired it), in one transaction:

1. Write one `QualityOrderReviewHistory` row, snapshotting **every** field
   this step is about to reset: `roundNumber` (the round being closed),
   `qaResourceId/AssignedAt/AssignedById`, `inspectionResult`,
   `inspectionNotes`, `inspectionEnteredAt/ById`, `submittedAt/ById`,
   **both** decision column-sets in full (`productDesignerDecision/
   DecidedAt/ById/Notes`, `pmoDecision/DecidedAt/ById/Notes` - including
   whichever one is `APPROVED` and is being superseded by the other's
   rejection), plus `reworkTrigger` (new enum `INSPECTION_FAILED |
   PRODUCT_DESIGNER_REJECTED | PMO_REJECTED`), `reworkReason` (the
   rejecting party's typed reason, required via `ConfirmDialog` for a
   rejection; null for an `INSPECTION_FAILED` trigger, where
   `inspectionNotes` already carries the "why"), `reworkClosedAt/ById`.
   Inspection-report attachments for this round need no snapshot of their
   own - they already carry `qualityOrderRound` and are never moved,
   so the history row's `roundNumber` is enough to find them again later
   (`Attachment.where({ qualityOrderId, qualityOrderRound: roundNumber })`).
2. Increment `currentRound`.
3. Clear `inspectionResult/Notes/EnteredAt/ById`, `submittedAt/ById`, and
   **both** decision column-sets back to `null` - a fresh round needs a
   fresh decision from both parties regardless of which one triggered the
   rework. **`qaResourceId/AssignedAt/AssignedById` is deliberately *not*
   cleared** - "re-inspection (same or different QA resource)" (the
   instruction this follows) reads as the current assignment carrying over
   as a default, freely reassignable same as always, not as something that
   has to be re-picked from scratch every round.
4. Set `status = REWORK`.

`QualityOrderReviewHistory` is therefore a **round archive**, one row per
closed round, not a per-decision log - the same "current-state columns +
paired append-only history table" shape this project has used since
`ProjectMember`/`ProjectMemberHistory`, just snapshotting a wider set of
columns per row than any prior use of that shape, because this is the first
entity where an entire multi-field round (not one current-state field) gets
reset at once.

No separate notification/task type distinguishes "reset by FAIL" from
"reset by rejection" - one `QUALITY_ORDER_REWORK` notification and the
`ENTER_INSPECTION_RESULT` task reappearing cover both (point 4); the
`reworkTrigger`/`reworkReason` on the history row is where the distinction
actually matters (an audit read), not the live signal.

### 3. Endpoint x role matrix

Visibility is layer-A only (ADR 0013/0015 point 9), unchanged. `PMO` means
project member (ADR 0017); `MANAGEMENT`/`ADMIN` stay see-all for reads.
`MERCHANDISER`* means *the Merchandiser assigned to this Quality Order* -
**`QualityOrder.assignedMerchandiserId`, its own column, not a join through
`ProtoWork`** (point 4 explains why). `ADMIN` is not a carve-in on any
starred row (ADR 0015 point 10's precedent) nor on `decision` (ADR 0009's
precedent).

| Endpoint | PMO (member) | PRODUCT_DESIGNER (member) | MERCHANDISER | MANAGEMENT | Non-member |
|---|---|---|---|---|---|
| `GET/POST/PATCH /qa-resources`, `.../deactivate`, `.../reactivate`, `DELETE` | 200/201 (+ADMIN) | 403 | 403 | 403 | n/a |
| `GET /qa-resources/candidates` | 200 (+ADMIN) | 403 | 200 | 403 | n/a |
| `GET /quality-orders`, `GET /quality-orders/:id`, `GET /shipping/:id` | 200 if member | 200 if member | 200 if member | 200 (see-all) | 404 |
| `POST /quality-orders/:id/qa-resource` (not once SUBMITTED/APPROVED)* | 403 | 403 | 201 | 403 | 404 |
| `POST /quality-orders/:id/inspection-result` (AWAITING_QA/INSPECTED/REWORK only)* | 403 | 403 | 201 | 403 | 404 |
| `POST /quality-orders/:id/submit` (INSPECTED only)* | 403 | 403 | 201 | 403 | 404 |
| `POST /quality-orders/:id/decision` (SUBMITTED only; role gate exactly `PRODUCT_DESIGNER`/`PMO`, no ADMIN) | 201 | 201 | 403 | 403 | 404 |
| `POST /quality-orders/:id/rework/reinspection-date` (REWORK only)* | 403 | 403 | 201 | 403 | 404 |
| `POST /quality-orders/:id/updates` (not once APPROVED)* | 403 | 403 | 201 | 403 | 404 |
| `POST /quality-orders/:id/reassign-merchandiser` (any time) | 201 (+ADMIN) | 403 | 403 | 403 | 404 |
| `POST /shipping/:id/complete`* | 403 | 403 | 201 | 403 | 404 |

`FINANCE`/`ENGINEERING` get 403/no-route everywhere above except the
inherited `GET`s, same reasoning as the first draft (§3's role table names
neither for Stage 6).

### 4. The ownership gap, and `QualityOrder`'s own merchandiser assignment

**The gap**: the first draft read Stage 6 ownership through
`protoWork.assignedMerchandiserId`, reasoning that §3 frames quality and
shipment as one continuous Merchandiser responsibility. That's still true
of *who does it* - but ADR 0019's forced-deactivation safety net only
re-queues an **uncompleted** `ProtoWork` (resets `assignedMerchandiserId`
to `null`, `status` back to `QUEUED`). A `ProtoWork` whose Quality Order is
still open is already `COMPLETED` - ADR 0019's reset logic doesn't fire for
it, doesn't apply to it, and was never written with it in mind. Deactivate
that Merchandiser and the Quality Order/Shipping is left pointing at an
account that can no longer act, with no PMO-visible signal and nothing to
reassign.

**Fix: `QualityOrder` gets its own `assignedMerchandiserId/At/ById`**,
seeded from `protoWork.assignedMerchandiserId` at creation (value only -
`assignedAt/ById` start `null`, meaning "inherited from Proto Work,
never explicitly reassigned at this stage," the same seeded-but-independent
shape `ProtoWork.currentDeliveryDate` already uses for `ProtoRequest.
agreedDeliveryDate`). From creation on, this column - **not** `ProtoWork`'s
- is the single source of truth for every Merchandiser-ownership check on
the Quality Order and (transitively, via `qualityOrder.
assignedMerchandiserId` - no separate column) its `Shipping`. The three
`QualityOrder` Merchandiser-only actions and `Shipping.complete` all check
this column directly, not a join through `ProtoWork`.

**New: `POST /quality-orders/:id/reassign-merchandiser`** - PMO (project
member) or ADMIN, same carve-in as `ProtoWork`'s own assign/reassign
(ADR 0015 point 10: this is PMO's single-party operational action, not an
ownership-restricted one). Requires the target be an active `MERCHANDISER`
project member. New append-only `QualityOrderMerchandiserAssignmentHistory`
(`qualityOrderId, merchandiserId, reassignedById, reassignedAt`) - one row
per explicit reassignment (the initial seed from `ProtoWork` is not logged
here, same reasoning `ProtoWork.currentDeliveryDate`'s own initial seed
isn't a `ProtoWorkDeliveryConfirmation` row). Web: `ConfirmDialog`, no
reason field (matches `ProtoWork`'s own assign/reassign, which has none
either). No status restriction - reassignment works at any `QualityOrder`
status, including after `APPROVED` while `Shipping` is still incomplete,
since that's exactly the case this exists to unblock.

**Amends ADR 0019's row 1** (same "a later ADR amends an earlier one in its
own text, rather than editing it" convention ADR 0017 already used against
ADR 0013) - row 1 is Slice B's whole picture of what a Merchandiser owes a
Project; Slice C widens it, the same way ADR 0019 point 3 already flagged
row 3 (Product Designer) would need a Slice-C/D-aware revisit. The
"uncompleted Proto Work" condition gains two siblings, each carrying row
1's existing Remove-from-Team/Deactivate/Change-role rules unchanged:

- **An open `QualityOrder`** (`status != APPROVED`) assigned to this user
  (via `QualityOrder.assignedMerchandiserId`, not `ProtoWork`'s).
- **An `APPROVED` `QualityOrder` whose `Shipping` isn't `completedAt` yet**
  - `QualityOrder.status` is terminal at `APPROVED`, so "is there still open
    work here" has to look one hop further, at `Shipping`, once that
    terminal state is reached.

**The override's mechanics differ from row 1's existing Proto-Work case,
per point 3's own instruction** - a forced deactivation (ADR 0019's
`force: true` path) does **not** attempt to "re-queue" a `QualityOrder`/
`Shipping` the way it re-queues a `ProtoWork` (there is no `QUEUED`-shaped
state to reset *into* here - `AWAITING_QA`/`INSPECTED`/`SUBMITTED`/`REWORK`/
`APPROVED` are the only states and none of them mean "nobody's assigned").
Instead, exactly like the existing `ADD_PMO`/`ADD_PRODUCT_DESIGNER`/
`ADD_ENGINEER` tasks (ADR 0019's "no new state to write at all" group): a
new task, `REASSIGN_MERCHANDISER`, is **live-computed** - a `QualityOrder`
(open, or `APPROVED` with an incomplete `Shipping`) whose
`assignedMerchandiser.isActive === false` - visible to that Project's PMO
members. The moment `isActive` flips to `false`, the task appears on its
own; no row is written, no reset happens, `QualityOrder.
assignedMerchandiserId` is left exactly as it was (a historical fact: this
is who was assigned when the account was deactivated) until a PMO calls
`reassign-merchandiser`. **Revised**: unlike `ADD_PMO`/`ADD_PRODUCT_
DESIGNER`/`ADD_ENGINEER`, this *does* get a notification -
`MERCHANDISER_REASSIGNMENT_NEEDED`, to that Project's `PMO` members, fired
once per affected `QualityOrder`/`Shipping` in the same transaction as the
forced deactivation. The silence those other three tasks get rests on
nobody having lost anything concrete to act on (a Project just needs *a*
PMO/Designer/Engineer, not a specific one) - here, a specific open piece of
work (an inspection mid-flight, a shipment not yet booked) just lost the
one person who could legally act on it, closer in kind to
`PROTO_WORK_REASSIGNMENT_NEEDED`'s "this is disruptive enough that the live
task alone isn't enough signal" than to the three quiet ones, even though
the mechanics (no reset, pointer left as-is) still differ from that
notification's own trigger.

### 4a. Amends ADR 0018's Project-cancel guard too

Found while implementing point 4: `projectService.cancelProject`'s existing
guard (ADR 0018, D1) blocks cancellation while any unconfirmed `ProtoRequest`
or uncompleted `ProtoWork` exists, on the reasoning that a confirmed
manufacturer order or active Proto Work is an external commitment that has
to be properly closed out first, not vanished out from under whoever's
relying on it (`assertProjectActive`'s freeze would otherwise silently
strand it). That reasoning applies just as much to an open `QualityOrder` -
a QA inspector engaged, or an `APPROVED` one awaiting shipment - and the
existing guard has no way to know about it: once a Project's `ProtoWork` is
`COMPLETED`, the guard's own "uncompleted Proto Work" check already reads
`false`, even though the Quality Order it produced can easily still be wide
open.

**Amends ADR 0018's cancel rule**: `cancelProject` gains a third check
alongside the existing two, using `qualityOrderRepository.
findManyOpenByProject` (point 4's own `openWhere`, already unifying "not
`APPROVED` yet" and "`APPROVED` but `Shipping` incomplete" into one query) -
named in the same 409 message, the same "parts.join" shape the existing two
checks already use. No structured `ConflictDetails` payload is added here
(the existing unconfirmed-Proto-Request/uncompleted-Proto-Work checks don't
carry one either - this stays consistent with them rather than making this
one check an exception). Proven end to end by extending the existing
"blocks cancellation while..." test to drive a Proto Work to completion,
confirm the now-auto-created Quality Order itself still blocks cancellation,
and resolve it (dual sign-off, then `Shipping.complete`) before cancellation
is allowed to succeed - the same chain `deleteCancelVoid.test.ts`'s and
`protoWork.test.ts`'s own N7/N4 tests needed extending for, once completing
a Proto Work stopped being the last word on "is this Merchandiser still
responsible for something" (point 4, above).

### 5. Bulk-readiness (§12, open question 2)

§12's traceability table links Quality Order to "the completed Proto Work
ID **and Bulk work ID**." Slice C doesn't model Bulk (`BulkRequest`/
`BulkWork` aren't tables yet, ADR 0006), but this ADR shapes `QualityOrder`
so Slice D can plug in without a breaking migration:

- `protoWorkId` becomes **nullable** (`String? @unique`, was `String
  @unique`) - no behavioral change in Slice C, where it's always set.
- A new `bulkWorkId String? @unique @db.Uuid` **scalar column, with no
  Prisma relation yet** - `BulkWork` doesn't exist as a model, and Prisma
  can't express a relation to a model that isn't defined, so this is a bare
  UUID column today, always `null`, carrying a comment pointing here.
- A hand-written `CHECK` constraint in the migration SQL (Prisma has no
  native primitive for this, same "opaque to Prisma's own diffing" category
  as ADR 0006's `dbgenerated()` sequences): `CHECK ((proto_work_id IS NOT
  NULL) <> (bulk_work_id IS NOT NULL))` - exactly one source, enforced at
  the database level starting now, even though `bulk_work_id` is always
  `null` until Slice D.
- **How Slice D plugs in**: add the `BulkWork` model (mirroring `ProtoWork`
  structurally), add the real foreign-key constraint from `bulk_work_id` to
  it via its own migration, and have `bulkWorkService.completeBulkWork`
  create a `QualityOrder` the same way `protoWorkService.completeProtoWork`
  does today (`bulkWorkId` set, `protoWorkId` null). **Nothing else in this
  ADR changes** - the status machine, the rework loop, both decision gates,
  `QualityOrderMerchandiserAssignmentHistory`, and `Shipping`'s
  auto-creation are all written against `QualityOrder` itself, not against
  `ProtoWork`, so none of it is Proto-specific.

### 6. QA master follows ADR 0018

Unchanged from the first draft: `canDelete` true only when zero
`QualityOrder.qaResourceId` rows reference it; hard delete PMO/ADMIN;
deactivation unconditional, with the same warning-and-task shape ADR 0018
gave Manufacturer (new row 9 in ADR 0019's table, below).

### 7. Shipping: what "completed" means

`Shipping.completedAt` means exactly step 29: courier, tracking reference,
and expected delivery date have been entered - a data-entry completion, not
a physical event. **It does not mean the prototype has been received or
reviewed.** Receiving and reviewing the sample is SOP §11 (Stage 7, Sample
Review), owned by the Product Designer, and is explicitly Slice D's - not
modeled, not implied, and not something `Shipping.completedAt` should ever
be read as standing in for. `SHIPPING_COMPLETED`'s notification to Product
Designer members (point 8) is framed as "ready for Slice D's eventual
Sample Review task," not as "received," for the same reason.

### 8. Tasks and notifications

**Tasks** (ADR 0014, computed live):

- `MERCHANDISER` (via `QualityOrder.assignedMerchandiserId`):
  `ASSIGN_QA_RESOURCE` (`AWAITING_QA`, `qaResourceId` null) ->
  `ENTER_INSPECTION_RESULT` (`AWAITING_QA` with `qaResourceId` set, **or**
  `REWORK` - same task type, different `occurredAt` source) ->
  `SUBMIT_QUALITY_ORDER` (`INSPECTED`) -> (nothing, while `SUBMITTED`) ->
  `ADD_SHIPPING_DETAILS` (`APPROVED`, `Shipping.completedAt` null). No
  separate task for "set the rework re-inspection date" - it's an action
  available throughout `REWORK` alongside the live `ENTER_INSPECTION_RESULT`
  task, not its own list entry.
- `PRODUCT_DESIGNER`/`PMO` (project members): `DECIDE_QUALITY_ORDER` while
  `SUBMITTED` and that role's own decision column is null - independently
  per role, as in the first draft.
- `PMO`/`ADMIN`: new `REASSIGN_MERCHANDISER` (point 4) and the unchanged
  `REASSIGN_QA_RESOURCE` (MERCHANDISER-facing, ADR 0019 row 9, below).

**Notifications** (same transaction, actor excluded, `ADMIN` never a
recipient):

- `QUALITY_ORDER_SUBMITTED` -> Project's `PRODUCT_DESIGNER` and `PMO`
  members.
- `QUALITY_ORDER_REWORK` -> the assigned Merchandiser, for **either**
  trigger (point 2b) - one type, the stored `reworkTrigger`/`reworkReason`
  is where the distinction lives, not the notification type.
- `QUALITY_ORDER_APPROVED` -> the assigned Merchandiser (`ADD_SHIPPING_
  DETAILS` just appeared).
- `SHIPPING_COMPLETED` -> Project's `PRODUCT_DESIGNER` members (point 7).
- `MERCHANDISER_REASSIGNMENT_NEEDED` -> Project's `PMO` members, on forced
  deactivation of a Merchandiser who owns an open Quality Order or an
  incomplete Shipping (point 4, revised) - one per affected
  QualityOrder/Shipping, same transaction as the deactivation.
- No notification for a single partial decision, QA-resource assignment, or
  inspection-result entry - same "working data" reasoning as the first
  draft.

### 9. New ADR 0019 rows

**Row 1 widens** (point 4, above) rather than a new row.

**New row 9** - 3rd-party QA resource deactivated while assigned to an
unsubmitted `QualityOrder` (`status` in `AWAITING_QA`/`INSPECTED`/
`REWORK`): warning on the Quality Order detail page, assigned Merchandiser
gets `REASSIGN_QA_RESOURCE` (reassignment is allowed at exactly those
statuses per point 3's table). Deactivated while `SUBMITTED` or `APPROVED`:
badge only, same as `ManufacturerMaster`'s confirmed-Proto-Request case
(ADR 0018).

No new row for "Product Designer/PMO as required decider on a submitted
Quality Order" - unchanged reasoning from the first draft: ADR 0017 point
4's unconditional last-PMO-removal block already covers PMO; row 3's
(Product Designer) Slice-C-aware widening, which ADR 0019 point 3 already
flagged as owed, is exactly where `DECIDE_QUALITY_ORDER` pending becomes
part of "is this Project's last Designer still needed."

## Consequences

- `schema.prisma`: new `QaResourceMaster`, `QualityOrder` (with
  `QualityOrderStatus`, `protoWorkId`/`bulkWorkId`, `currentRound`, both
  decision column-sets, `assignedMerchandiserId/At/ById`, `reworkExpectedReinspectionDate`),
  `QualityOrderReviewHistory`, `QualityOrderUpdate`,
  `QualityOrderMerchandiserAssignmentHistory`, `Shipping`. New enums
  `QaInspectionResult`, `QualityOrderStatus`, `QualityOrderReworkTrigger`.
  `Attachment` gains `qualityOrderId`/`qualityOrderRound`. Hand-written
  `CHECK` constraint (point 5) and two new `dbgenerated()` sequences
  (`QO-`, `SHP-`) in the migration SQL, same procedure as every existing
  prefix.
- `packages/shared-types`: all of the above, plus `TASK_TYPES` gains
  `ASSIGN_QA_RESOURCE`, `ENTER_INSPECTION_RESULT`, `SUBMIT_QUALITY_ORDER`,
  `DECIDE_QUALITY_ORDER`, `ADD_SHIPPING_DETAILS`, `REASSIGN_QA_RESOURCE`,
  `REASSIGN_MERCHANDISER`; `NotificationType` gains
  `QUALITY_ORDER_SUBMITTED`, `QUALITY_ORDER_REWORK`,
  `QUALITY_ORDER_APPROVED`, `SHIPPING_COMPLETED`,
  `MERCHANDISER_REASSIGNMENT_NEEDED`.
- Migration: backfills a `QualityOrder` (`AWAITING_QA`, `assignedMerchandiserId`
  copied from the `ProtoWork`) for every pre-existing `COMPLETED` `ProtoWork`
  that doesn't already have one.
- `services/visibility.ts`: `QualityOrder`/`Shipping` branch, layer-A-only;
  a third `assertAttachmentVisible`-style branch for inspection reports.
- New `services/qaResourceService.ts`, `services/qualityOrderService.ts`
  (owns the round-close/history-snapshot transaction, the status machine,
  `assertIsAssignedMerchandiser` keyed off its own `assignedMerchandiserId`
  - **not reusing** `protoWorkService`'s version), `services/
  shippingService.ts`.
- `services/protoWorkService.ts`: `completeProtoWork` gains the
  `QualityOrder`-creation step (seeding `assignedMerchandiserId` from its
  own `assignedMerchandiserId`).
- `services/userManagementService.ts`: the ADR 0019 consequence computation
  widens per point 4 - new query for open-QualityOrder/incomplete-Shipping
  assigned to the target user, folded into both the default-block 409 and
  (as a no-op, task-only) the `force: true` path.
- `services/projectService.ts`: `assertNotResponsibleForUnfinishedWork`
  (N7's `removeMember` guard) gets the identical widening, Project-scoped;
  `cancelProject` gains the point 4a amendment to ADR 0018's own guard.
- `services/taskService.ts`, `notificationService.ts`: new functions per
  point 8.
- `lib/deliveryDate.ts`/`businessClock.ts`: reused as-is for
  `reworkExpectedReinspectionDate` and `Shipping.expectedDeliveryDate`.
- New routes: `qaResourceRoutes`, `qualityOrderRoutes`, `shippingRoutes`.
- Required tests beyond the ordinary happy-path/role-gate coverage: a FAIL
  inspection never reaches `submit`; a rejection after a PASS preserves the
  prior round in `QualityOrderReviewHistory` with both decisions intact
  (including the one that was `APPROVED`); a second rejection increments
  `currentRound` again and archives a second row; `Shipping` cannot be
  created via any path while `QualityOrder.status !== APPROVED`; a
  Merchandiser force-deactivated with an open Quality Order leaves
  `assignedMerchandiserId` untouched, surfaces `REASSIGN_MERCHANDISER` live,
  and fires `MERCHANDISER_REASSIGNMENT_NEEDED` to that Project's PMO
  members; the `CHECK` constraint rejects a row with both or neither of
  `protoWorkId`/`bulkWorkId` set, at the database level, independent of any
  service-level check; the migration backfill creates exactly one
  `QualityOrder` per pre-existing `COMPLETED` `ProtoWork` lacking one, and
  is idempotent if run twice (no duplicate created for a `ProtoWork` that
  already has one, including one created by a prior run of itself);
  `cancelProject` still 409s once a Proto Work completes, naming the
  auto-created Quality Order, and only succeeds once it's fully resolved
  (point 4a).

## Alternatives considered

*(Carried over from the first draft, still valid: void-and-recreate on
rejection, rejected per 2b; opening full `/qa-resources` CRUD to
Merchandiser, rejected per point 1; a third inspection-result value,
deferred per point 2. New alternatives from this revision:)*

- **Per-decision history rows** (one `QualityOrderReviewHistory` row per
  decision, with a `role` discriminator), rather than one row per closed
  round carrying both decision column-sets. Rejected: a round closes with
  *both* decisions' final state meaningful together (one party's stale
  `APPROVED` sitting next to the other's `REJECTED` is exactly the fact
  worth preserving), and splitting that across two rows would need a shared
  "round" key to reassemble anyway - simpler to just make the round itself
  the row.
- **Give `Shipping` its own `assignedMerchandiserId`**, independent of
  `QualityOrder`'s. Rejected: `Shipping` is always created *from* an
  `APPROVED` `QualityOrder` in the same transaction, and nothing in the SOP
  suggests handing shipment to a third person different from whoever ran
  the inspection - reading through `qualityOrder.assignedMerchandiserId`
  (itself now independent of `ProtoWork`'s) is one join, not two, and one
  `reassign-merchandiser` action covers both stages at once.
- **Have forced deactivation re-queue the Quality Order the same way it
  re-queues a Proto Work** (clear `assignedMerchandiserId` to `null`,
  invent a "nobody assigned" status). Rejected per point 4's own
  instruction and the lack of a natural "unassigned" state in
  `QualityOrderStatus` - inventing one just to mirror `ProtoWork`'s shape
  would be forcing symmetry where the two entities' lifecycles actually
  differ; the live `REASSIGN_MERCHANDISER` task, same minimal-footprint
  shape as `ADD_PMO`, is cheaper and doesn't require deciding what "QUEUED"
  would even mean for a Quality Order already mid-inspection.
- **Require `reworkExpectedReinspectionDate` to be set before a new
  inspection result can be entered** (a hard precondition, not just an
  available action during `REWORK`). Rejected: the instruction frames
  posting updates and setting the date as things the Merchandiser does
  *during* rework, not a gate on getting out of it; the SOP is silent here
  either way (2b), and adding an unrequested precondition narrows a
  judgment call further than asked.
- **A full new `BulkWork`-shaped table now, built but unused**, instead of
  a bare nullable column + `CHECK` constraint. Rejected per the instruction
  ("don't build Bulk now") and ADR 0018's own precedent against ceremony
  that looks like a safety net but isn't one yet (the "write a one-time
  backfill migration anyway" alternative it rejected for the same reason).
