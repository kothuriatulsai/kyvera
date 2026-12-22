# 0020 — Quality Order (Stage 6) and Shipping ID

## Status

Proposed, 2026-12-23 (Slice C). Not implemented yet - this ADR lands on its
own, before any schema/service/route code, per the precedent ADR 0019 set
("Phase 0... lands first, on its own, before any of the phases in
Consequences begin").

## Context

Slice A (ADR 0006/0007/0008/0009/0013) covers SOP Stages 1-3. Slice B (ADR
0015/0017) covers Stage 4 (manufacturer/PO/confirm) and Stage 5 (Proto Work
execution and completion). Slice C is the SOP's Stage 6 (§10, steps 25-29):
once a Proto Work completes, the system auto-creates a Quality Order; a
Merchandiser assigns a third-party QA resource, enters inspection results,
and submits the Quality Order for dual sign-off by the Product Developer and
PMO; once approved, a Shipping ID is auto-created and the Merchandiser adds
courier/tracking/expected-delivery details. Stage 7 (Sample Review, §11) is
Slice D's and is not modeled here - this ADR stops exactly where Stage 6's
output (an approved Quality Order + a completed Shipping record) stops.

**NiTISI confirmed, 2026-12-23: "Product Developer" (SOP §10 step 27, §13)
is the existing `PRODUCT_DESIGNER` role - not a new role.** Open question 1
in `nitisi-ops-sop-v1.md` is marked answered. No schema/role-table change
follows from this beyond using `PRODUCT_DESIGNER` wherever the SOP says
"Product Developer."

## Decision

### 1. Data model

**`QaResourceMaster`** - master data, not a `users` row, mirroring
`ManufacturerMaster` (ADR 0015 point 1) field-for-field: `id, name,
contactName?, contactEmail?, contactPhone?, isActive, createdById, createdAt,
nameKey (unique), contactEmailKey? (unique)`. Deliberately **no `code`**,
same reasoning as `ManufacturerMaster`: the SOP's §12 traceability table
lists a system-generated code for every lifecycle record it names and not
for the QA resource. Deactivated, never deleted while any `QualityOrder`
references it (`qaResourceId`, `onDelete: Restrict`) - see point 6.

Built with `nameKey`/`contactEmailKey` as real unique columns from day one
(ADR 0018 N5's shape), **with no duplicate-merge migration step** - unlike
`ManufacturerMaster`, which retrofitted uniqueness onto a table that could
already have had duplicate rows, `QaResourceMaster` doesn't exist yet, so
there is nothing to merge. The migration can add the unique indexes directly.

Management (`GET/POST/PATCH /qa-resources`, `.../deactivate`,
`.../reactivate`, `DELETE /qa-resources/:id`) is PMO/ADMIN-only, same as
`/manufacturers`. **One deliberate divergence from the `ManufacturerMaster`
shape**: the manufacturer picker is used by PMO, who already manages
`/manufacturers`; the QA-resource picker (step 25) is used by the **assigned
Merchandiser**, who has no other reason to hold PMO/ADMIN-level master-data
access. So this ADR adds a second, narrowly-scoped read endpoint, `GET
/qa-resources/candidates` (id/name/isActive only, same shape as ADR 0013
point 6's `members/candidates`), open to `MERCHANDISER` in addition to
`PMO`/`ADMIN` - the full admin CRUD surface stays PMO/ADMIN-only exactly
like `/manufacturers`.

**`QualityOrder`** - one row per completed `ProtoWork` (`protoWorkId`
`@unique`), code `QO-`, created inside `protoWorkService.completeProtoWork`'s
own transaction, immediately after `ProtoWork.completedAt` is set - the same
"auto-create the next record in the same transaction as the action that
produces it" pattern as `ProtoRequest.confirm` creating `ProtoWork` (ADR
0015 point 4). `projectId` denormalized, same reason as every sibling table.

All fields nullable, populated progressively, the same "nullable fields plus
timestamps, not a status enum" shape ADR 0006 established and every later
slice has reused:

- `qaResourceId/AssignedAt/AssignedById` - step 25. Reassignable any time
  before submission (same reasoning as `ProtoRequest.manufacturerId`
  pre-confirm, ADR 0015 point 2).
- `inspectionResult` (new enum `QaInspectionResult { PASS, FAIL }`),
  `inspectionNotes?`, `inspectionEnteredAt/ById` - step 26. 400s if no QA
  resource assigned yet (same ordering check as `uploadPo`'s "manufacturer
  must be assigned first," ADR 0015's 2026-11-08 fix).
- `submittedAt/ById` - step 27's explicit submit action. Locks the
  inspection result the same way `confirmedAt` locks Stage 4's fields -
  409 on a further `inspection-result` write once submitted.
- `productDesignerDecision/DecidedAt/ById/Notes` and
  `pmoDecision/DecidedAt/ById/Notes` (both reusing the existing
  `ApprovalDecision` enum, `APPROVED | REJECTED`, same as `TechPackApproval`
  - ADR 0006's own Consequences note already anticipated reusing this enum
  a second time) - two independent decisions against the **same**
  submission, step 27's "confirmation/approval by the Product Developer and
  PMO."
- `completedAt` - set by the service the instant both decisions read
  `APPROVED` (whichever one lands second), in the same transaction that
  creates `Shipping` (see point 2's "auto-create" note below) - the direct
  analogue of `ProtoRequest.confirmedAt` triggering `ProtoWork` creation.

**No separate `bulkWorkId` column**, despite §12's traceability table
listing "Linked to completed Proto Work ID **and Bulk work ID**" - open
question 2 (typo, or intentional?) is unanswered, and the Bulk cycle isn't
modeled in any slice yet. Same "don't block on an unconfirmed answer, revisit
the field later" judgment call ADR 0006 point 6 already made for
`Project.phase`/`productCategory`.

**`QualityOrderReviewHistory`** - append-only, paired with
`QualityOrder`'s current-state decision columns the same way
`ProtoWorkDeliveryConfirmation` pairs with `ProtoWork.currentDeliveryDate`:
`qualityOrderId, role (PRODUCT_DESIGNER | PMO), decision, decidedById,
decidedAt, notes?`. One row per decision **ever made**, including ones a
later rejection resets off the current-state row (see point 2) - this is
the only place a past round's decision survives once the current-state
columns are cleared for a redo.

**`Shipping`** - one row per completed `QualityOrder` (`qualityOrderId`
`@unique`), code `SHP-`, created automatically the instant `QualityOrder.
completedAt` is set (same transaction, same "auto-create the next record"
pattern). `projectId` denormalized. Fields: `courier?, trackingNumber?,
expectedDeliveryDate? (@db.Date), completedAt?/ById?` - all four set
together by one action, step 29's "merchandiser completes the shipping id."
`expectedDeliveryDate` is validated the same way Stage 4/5's dates are (ADR
0015 U4): strictly after "today" in the business timezone
(`businessClock.isPastOrPresentBusinessDate`) - a shipment's expected
arrival is the same kind of forward-looking commercial date as an agreed
delivery date or a reconfirmation, so the same rule applies for the same
reason.

**No ownership/assignment column of its own on `QualityOrder` or
`Shipping`.** The SOP doesn't describe PMO assigning a *different*
Merchandiser to the Quality Order - §3's own role table already gives the
Merchandiser "quality inspection, quality results, and shipment
coordination" as one continuous responsibility alongside manufacturer
tracking. So ownership is read through the join already in place:
`protoWork.assignedMerchandiserId`. The three Merchandiser-only actions on
`QualityOrder` (assign QA, enter result, submit) and the one on `Shipping`
(complete) reuse `protoWorkService.assertIsAssignedMerchandiser` against the
parent `ProtoWork`, not a new check - no new column, no new "assign" action,
and ADR 0015 point 7/10's reasoning (and its ADMIN exclusion) carries over
unchanged: this is still "a specific person's job," not a generic
operational action.

### 2. The hard rule (§13) and what a rejection does

> "A prototype must not be shipped until the Quality Order has been
> submitted and the required Product Developer and PMO confirmation has
> been obtained."

This is enforced structurally, not by a runtime guard that could be
forgotten: `Shipping` **cannot be created at all** until `QualityOrder.
completedAt` is set, and `completedAt` is only ever set once both
`productDesignerDecision` and `pmoDecision` read `APPROVED`. There is no
"ship anyway" code path to disable - the same "unreachable by construction"
shape ADR 0018 used for Project-cancel's Phase 4 guards ("each only proceeds
while its own Proto Request is unconfirmed or its own Proto Work isn't
completed... so a Project reachable by any of them can never be
CANCELLED").

**A rejection by either party (§13 is silent on this - an extension this
ADR has to decide, same as every SOP-silent judgment call elsewhere in this
project) resets the current submission for a redo, in one transaction:**

1. Write a `QualityOrderReviewHistory` row for the rejecting party's decision
   (role, `REJECTED`, who, when, a required reason/notes - same
   `ConfirmDialog`-with-reason bar as `TechPackApproval`'s rejection).
2. Clear `inspectionResult/Notes/EnteredAt/ById`, `submittedAt/ById`, and
   **both** `productDesignerDecision*` and `pmoDecision*` current-state
   columns back to `null` - a fresh round starts from "enter inspection
   result" (step 26), not from "assign QA resource" (step 25); the QA
   resource assignment itself isn't invalidated by a bad result.
3. The assigned Merchandiser's `ENTER_INSPECTION_RESULT` task reappears live
   (computed from the now-null `inspectionResult`, no new state needed) and
   a new notification tells them why (point 4).

This is a judgment call between two existing precedents, and lands closer to
`ProtoWorkDeliveryConfirmation`'s "current state + append-only history" shape
than to `TechPack`'s "void and create a new numbered record" shape: unlike a
Tech Pack revision (a genuinely new document, worth its own number so a
reader can tell which draft is which), a re-inspection of the **same**
prototype against the **same** Quality Order isn't a new record in the
SOP's own vocabulary - §12 names exactly one creation point for a Quality
Order ("After Proto Work completion"), with no "a new Quality Order ID is
created on rejection" clause the way §13 explicitly gives Tech Pack
rejection one. Every past round's decision is still fully recoverable from
`QualityOrderReviewHistory` - nothing is lost, only the current-state columns
move on.

**If both approve**, `completedAt` is set and `Shipping` is created, same
transaction, regardless of which approval lands second.

### 3. Endpoint × role matrix

Visibility is layer-A only (ADR 0013/0015 point 9's rule, extended
unchanged): any role that's a member of (or sees all of) the Project sees
its Quality Order/Shipping the same way it already sees that Project's Proto
Work. Following ADR 0017, `PMO` means *project member*; `MANAGEMENT`/`ADMIN`
stay see-all. `MERCHANDISER`* in the starred rows means *the Merchandiser
assigned to this Proto Work* (via `protoWork.assignedMerchandiserId`), not
any Merchandiser project member - a non-assigned Merchandiser gets 403, not
the 201 the column implies for the assignee. `ADMIN` is **not** a carve-in on
any starred row (ADR 0015 point 10's precedent) nor on the decision gate
(ADR 0009's precedent) - every other write here is a normal ADMIN carve-in,
same as the rest of this codebase.

| Endpoint | PMO (member) | PRODUCT_DESIGNER (member) | MERCHANDISER | MANAGEMENT | Non-member |
|---|---|---|---|---|---|
| `GET/POST/PATCH /qa-resources`, `.../deactivate`, `.../reactivate`, `DELETE` | 200/201 (+ADMIN) | 403 | 403 | 403 | n/a |
| `GET /qa-resources/candidates` | 200 (+ADMIN) | 403 | 200 | 403 | n/a |
| `GET /quality-orders`, `GET /quality-orders/:id`, `GET /shipping/:id` | 200 if member | 200 if member | 200 if member | 200 (see-all) | 404 |
| `POST /quality-orders/:id/qa-resource`* | 403 | 403 | 201 | 403 | 404 |
| `POST /quality-orders/:id/inspection-result`* | 403 | 403 | 201 | 403 | 404 |
| `POST /quality-orders/:id/submit`* | 403 | 403 | 201 | 403 | 404 |
| `POST /quality-orders/:id/decision` (role gate: exactly `PRODUCT_DESIGNER` or `PMO`, no ADMIN) | 201 | 201 | 403 | 403 | 404 |
| `POST /shipping/:id/complete`* | 403 | 403 | 201 | 403 | 404 |

`FINANCE` and `ENGINEERING` get 403/no-route everywhere above except the
inherited `GET`s (layer A) - §3's role table names neither as a Stage 6
process owner, same reasoning ADR 0015 point 11 used to give ENGINEERING no
new Stage 5 task.

### 4. Tasks and notifications

**Tasks** (ADR 0014, computed live, never stored):

- `MERCHANDISER` (assigned): `ASSIGN_QA_RESOURCE` (QualityOrder exists,
  `qaResourceId` null) -> `ENTER_INSPECTION_RESULT` (`qaResourceId` set,
  `inspectionResult` null) -> `SUBMIT_QUALITY_ORDER` (`inspectionResult`
  set, `submittedAt` null) -> `ADD_SHIPPING_DETAILS` (`Shipping` exists,
  `completedAt` null). Exactly one of these four is ever live at once per
  Quality Order, mirroring Stage 4's own progressive-task shape.
- `PRODUCT_DESIGNER` (project member): `DECIDE_QUALITY_ORDER` while
  `submittedAt` is set and `productDesignerDecision` is null.
- `PMO` (project member): the same `DECIDE_QUALITY_ORDER` task type, its own
  independent condition (`pmoDecision` null) - both roles can see it live at
  once, each clearing only their own.
- `occurredAt` per ADR 0015 U3's existing convention: the QA-assignment
  timestamp for `ENTER_INSPECTION_RESULT`, the inspection-entry timestamp
  for `SUBMIT_QUALITY_ORDER`, `submittedAt` for `DECIDE_QUALITY_ORDER`, the
  Quality-Order-creation timestamp for `ASSIGN_QA_RESOURCE`, and
  `QualityOrder.completedAt` for `ADD_SHIPPING_DETAILS`.
- No `overdue` on any of these - the SOP names no deadline for Stage 6 the
  way step 22 names one for delivery-date reconfirmation (ADR 0015 U3's own
  narrow scope).

**Notifications** (same shape as every existing one: written in the
triggering service's own transaction, actor excluded, `ADMIN` never a
recipient):

- `QUALITY_ORDER_SUBMITTED` -> that Project's `PRODUCT_DESIGNER` and `PMO`
  members (both roles' new task appearing at once).
- `QUALITY_ORDER_REJECTED` -> the assigned Merchandiser (their
  `ENTER_INSPECTION_RESULT` task reappearing isn't enough signal on its
  own for something this disruptive - same reasoning as ADR 0019's
  `PROTO_WORK_REASSIGNMENT_NEEDED`).
- `QUALITY_ORDER_APPROVED` -> the assigned Merchandiser (`ADD_SHIPPING_
  DETAILS` task just appeared).
- `SHIPPING_COMPLETED` -> that Project's `PRODUCT_DESIGNER` members - the
  same "notify ahead of the task list entry that will eventually pair with
  it" move ADR 0015 point 12 made for `PROTO_WORK_COMPLETED` before Slice C
  existed to receive it: Stage 7 (Sample Review, Slice D) is Product
  Designer's job and isn't modeled yet.
- **No notification** on QA-resource assignment or inspection-result entry
  - same "working data, not a handoff" reasoning ADR 0015 already applied to
  delivery-date reconfirmations and chat updates: the same Merchandiser is
  still the one acting next.
- **No notification on a single partial decision** (one of the two
  approvers deciding while the other hasn't yet) - the other party's task
  was already live before this decision landed; nothing changed about
  *their* task, so there's no "whose task just changed" question to answer
  for them specifically.

### 5. New ADR 0019 invariant rows

Two additions to ADR 0019's table, both found by applying its own stated
method (every "someone is responsible" pointer) to this slice:

**Row 1 (assigned Merchandiser) widens, not a new row.** ADR 0019's row 1
condition - "assigned Merchandiser on an uncompleted Proto Work" - is Slice
B's whole picture of what a Merchandiser owes a Project, same as ADR 0019
point 3 already flagged row 3 (Product Designer) would need revisiting once
Slice C landed. **This is that revisit, for Merchandiser instead of
Designer**: a `ProtoWork.status === COMPLETED` no longer means "nothing left
for this Merchandiser to do" once Stage 6 exists - its `QualityOrder` might
still be open (`completedAt` null) or its `Shipping` might still be
incomplete (`completedAt` null). `protoWorkRepository.findManyAssignedTo`
(N4's check, and the force-deactivate consequence computation, ADR 0019
point 3 of the Deactivation decision) must widen its join to also catch
these two states, or a Merchandiser could be deactivated/force-deactivated
out of an open Quality Order with nobody responsible for it, the exact gap
row 1 exists to close. Same "Remove from Team: Block, Deactivate: block
by default with an explicit ADMIN override, Change role: Block" shape as
today, just a wider "is there open work" condition feeding all three.

**New row 9 - 3rd-party QA resource on an open (unsubmitted) Quality
Order.** Mirrors ADR 0018's existing Manufacturer edge case (row 5
equivalent) exactly, just with the Merchandiser as the one who sees the
warning/task instead of PMO, since the Merchandiser is the one who assigns a
QA resource here: deactivating a `QaResourceMaster` while assigned to a
Quality Order that hasn't been submitted yet -> Quality Order detail page
shows a warning ("QA resource inactive - reassign") and the assigned
Merchandiser gets a new task, `REASSIGN_QA_RESOURCE` (reassignment
pre-submission is already allowed, same as `qa-resource` being re-postable
any time before `submittedAt`). Deactivating one already on a **submitted**
Quality Order: no warning, no task - the inspection already happened: badge
only, same as Manufacturer's confirmed-Proto-Request case.

No new row for "Product Designer/PMO as required approver on a submitted
Quality Order" - ADR 0017 point 4's existing "last active PMO member of a
Project cannot be removed" is already unconditional (not keyed to any
specific pending item), so it already covers this case; row 3's (Product
Designer) condition is the one ADR 0019 point 3 already flagged as needing
a Slice-C-aware revisit, and `DECIDE_QUALITY_ORDER` pending is exactly the
widened condition that revisit adds, same shape as the Merchandiser widening
above.

### 6. QA master follows ADR 0018

`QaResourceMaster.canDelete` is `true` only when zero `QualityOrder` rows
reference it (`qaResourceId`) - identical shape to `ManufacturerMaster.
canDelete` (zero `ProtoRequest` rows). Hard delete is PMO/ADMIN (same gate as
create/update). Deactivation is unconditional (point 5's warning/task is
guidance, not a block - same "Allowed, by design" shape ADR 0018 gave
Manufacturer).

## Consequences

- `schema.prisma`: new `QaResourceMaster`, `QualityOrder`,
  `QualityOrderReviewHistory`, `Shipping` models; new enums
  `QaInspectionResult` (`PASS | FAIL`) and `QualityOrderDeciderRole`
  (`PRODUCT_DESIGNER | PMO`, for `QualityOrderReviewHistory.role`). Two new
  `dbgenerated()` sequences/`format_code()` calls (`QO-`, `SHP-`), same
  migration-SQL procedure as every existing prefix (ADR 0006).
- `packages/shared-types`: `QaResourceMaster`, `QualityOrder`,
  `QualityOrderReviewHistory`, `Shipping`, request bodies for every new
  endpoint; `TASK_TYPES` gains `ASSIGN_QA_RESOURCE`,
  `ENTER_INSPECTION_RESULT`, `SUBMIT_QUALITY_ORDER`, `DECIDE_QUALITY_ORDER`,
  `ADD_SHIPPING_DETAILS`, `REASSIGN_QA_RESOURCE`; `NotificationType` gains
  `QUALITY_ORDER_SUBMITTED`, `QUALITY_ORDER_REJECTED`,
  `QUALITY_ORDER_APPROVED`, `SHIPPING_COMPLETED`.
- `services/visibility.ts`: a `QualityOrder`/`Shipping` branch mirroring
  `ProtoWork`'s layer-A-only rule exactly (point 3).
- `services/protoWorkService.ts`: `completeProtoWork` gains the
  `QualityOrder`-creation step in its existing transaction.
  `assertIsAssignedMerchandiser` is reused (not duplicated) by the new
  `qualityOrderService`/`shippingService`, taking the `ProtoWork` reached via
  `qualityOrder.protoWork`/`shipping.qualityOrder.protoWork`.
  `findManyAssignedTo` widens per point 5.
- New `services/qaResourceService.ts` (mirrors `manufacturerService.ts`
  structurally), `services/qualityOrderService.ts`,
  `services/shippingService.ts`.
- `services/taskService.ts`: new per-role task functions for the five new
  task types; `pmoTasks`/`designerTasks`/`merchandiserTasks` each gain one
  more underlying query.
- `services/notificationService.ts`: four new notify functions, reusing
  `projectMemberIdsByRole` for the two role-fanout ones.
- `services/userManagementService.ts`: the force-deactivate consequence
  computation (ADR 0019) widens for the Merchandiser case per point 5.
- `lib/deliveryDate.ts`/`businessClock.ts`: reused as-is for
  `Shipping.expectedDeliveryDate`'s future-date check - no change needed,
  just a second caller.
- New routes: `qaResourceRoutes`, `qualityOrderRoutes`, `shippingRoutes`,
  mounted the same way `manufacturerRoutes`/`protoWorkRoutes` are today.
- Seed: no new seeded QA resources required (same "zero rows, nothing to
  merge" starting point ADR 0018 N5 confirmed for Manufacturer) - the e2e
  smoke test creates what it needs, same as it does for Manufacturer today.

## Alternatives considered

- **Void-and-recreate on Quality Order rejection**, mirroring `TechPack`'s
  reject-voids-and-creates-a-new-numbered-record shape exactly (new `QO-`
  code per rejection cycle). Rejected per point 2: §12 names exactly one
  creation point for a Quality Order, with no "a new one on rejection"
  clause the way §13 gives Tech Pack rejection one explicitly; a `TechPack`
  rejection also produces a genuinely new document worth distinguishing by
  number, where a Quality Order re-inspection is the same prototype's same
  inspection redone, better served by resetting current state with full
  history preserved underneath.
- **Give `QualityOrder`/`Shipping` their own `assignedMerchandiserId`**,
  independent of `ProtoWork`'s. Rejected: the SOP never describes handing
  Stage 6 to a different Merchandiser than the one who tracked Stage 5, and
  inventing a second assignment step would be a requirement nobody asked
  for, not a faithful reading of §3's "quality inspection... and shipment
  coordination" as one continuous Merchandiser responsibility.
- **Open full `/qa-resources` CRUD access to `MERCHANDISER`**, instead of a
  narrow `candidates` endpoint, since the Merchandiser is the one who
  actually uses the picker. Rejected for the same reason ADR 0013 point 6
  rejected relaxing `/users` for the add-member picker: a narrow, read-only,
  minimal-shape endpoint for the one thing the role actually needs, rather
  than widening an admin-management surface (create/edit/deactivate other
  roles have no business touching).
- **A third `inspectionResult` value** (e.g. `CONDITIONAL_PASS`) - the SOP's
  §10 step 26 just says "quality results" with no enumerated values.
  Considered and deferred: `PASS`/`FAIL` is the minimal faithful reading;
  nothing today needs a third state, and `ApprovalDecision`'s own
  Consequences precedent (ADR 0006) shows this codebase is comfortable
  widening an enum later if a real need shows up, rather than guessing one
  in now.
- **Let `force: true` deactivation (ADR 0019) also reset an open Quality
  Order's QA-resource assignment**, symmetric with its Proto-Work-merchandiser
  reset. Not needed: `QaResourceMaster` isn't a `User` row, so deactivating a
  *user* Merchandiser never touches `qaResourceId` at all - the two
  "assigned X" concepts (a user Merchandiser on a ProtoWork, a QA resource
  on a QualityOrder) don't share a deactivation path, just a deactivation
  *shape* (ADR 0018's Manufacturer-style warning+task).
