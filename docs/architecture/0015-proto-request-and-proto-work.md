# 0015 — Manufacturer master, Proto Request Stage 4, Proto Work (Stage 5)

## Status

Accepted and implemented, 2026-11-06. Point 7 revised 2026-11-08, before
merge. Points 7 and 10 revised again 2026-11-10, after merge, while building
Slice B's web UI - see the dated note under point 10 and in Consequences.

## Context

Slice A (ADR 0006/0007/0008/0009, hardened by ADR 0013's visibility model and
ADR 0014's tasks/notifications) covers SOP Stages 1-3: Project -> Tech Pack
-> Engineering confirmation -> Management approval -> `ProtoRequest`
created. Slice B is the SOP's Stage 4 (§8: assign a manufacturer, negotiate
commercial terms, Finance uploads the PO, confirm) and Stage 5 (§9: the
confirmed request is released to a Work Queue, PMO assigns a Merchandiser,
who tracks the manufacturer's progress and reconfirms the delivery date at
intervals, then marks the work completed). Stage 6 (Quality Order) and
`QaResourceMaster` are Slice C's and are not modeled here - this ADR stops
exactly where the confirmed-work lifecycle described by steps 20-23 stops.

## Decision

**1. `ManufacturerMaster` is master data, not a `users` row** (ADR 0006
point 7) - `id, name, contactName?, contactEmail?, contactPhone?, isActive,
createdById, createdAt`. Deliberately **no `code`**: the SOP's own §12
traceability table lists a system-generated code for every lifecycle record
it names, and does not for Manufacturer - read as a deliberate signal that
it isn't part of that ID chain, the same way ADR 0006 point 7 already
treats Manufacturer as master data rather than a lifecycle entity.
Deactivated, never deleted, like `User`; every FK to it (`ProtoRequest.
manufacturerId`) is `onDelete: Restrict`.

Management is PMO/ADMIN-only end to end (`/manufacturers`), reads included -
narrow operational data for the assign-manufacturer picker, the same framing
ADR 0013 point 6 already used for `GET /projects/:id/members/candidates`
over relaxing `GET /users`. No other role has a reason to browse the full
roster: the manufacturer *assigned* to a given Proto Request travels on
that Proto Request's own response for every role that can see it at all.

**2. Stage 4's fields are added directly to `ProtoRequest`**, not a new
table - ADR 0006 point 8 already called this out as one record whose
lifecycle spans Stages 3-4, and that holds for Stage 4's own sub-steps too.
All new fields are nullable, populated progressively as PMO/Finance work
through steps 15-19, and locked in once `confirmedAt` is set:
`manufacturerId/manufacturer`, `manufacturerAssignedAt/By`, `commercialNotes`
(steps 15-16); a `poAttachment` back-relation (step 17, see point 3);
`agreedDeliveryDate`, `confirmationNote`, `confirmedAt/By` (steps 18-19).

Reassignment (`POST .../manufacturer` again) is allowed any time before
confirmation - the SOP doesn't forbid revising the manufacturer choice
mid-negotiation, and locking it on first assignment would make a PMO typo
or a renegotiation unfixable short of voiding the whole Proto Request.
Every Stage 4 write 409s once `confirmedAt` is set.

**3. The PO is an `Attachment` owned by the `ProtoRequest`, via a new
nullable, `@unique` `protoRequestId` column on `Attachment`** - exactly what
ADR 0008's own comment predicted ("more owner columns are added here as
later slices need them, e.g. a purchase order in Slice B"). `@unique`
enforces one PO per Proto Request at the database level, the same shape as
`TechPackConfirmation.techPackVersionId`. No separate `poUploadedAt/By`
columns on `ProtoRequest` - `poAttachment.uploadedAt/uploadedBy` already
carries that, and there's a direct 1:1 relation to join, unlike `TechPack.
voidReason` (which exists precisely because `TechPack` has no single child
row to read that from).

Uploading is a 409 once a PO already exists (no silent replace) and once
the Proto Request is confirmed - fixing a wrong PO is a human/support
action, not an API path, matching this project's general stance that
correcting a mistake is a deliberate, visible action (e.g. a rejected Tech
Pack gets a new TechPack number, not a silent file swap) rather than an
invisible overwrite of something already relied upon downstream.

**4. `ProtoWork` is Stage 5's own entity** (ADR 0006 point 8's table named
it for Slice B specifically), code `PW-`, one row per confirmed
`ProtoRequest` (`protoRequestId` is `@unique`): `status` (`QUEUED` ->
`ASSIGNED` -> `COMPLETED`), the assigned Merchandiser (`assignedMerchandiserId/
At/By`), `currentDeliveryDate` (seeded from `ProtoRequest.agreedDeliveryDate`
at creation), and `completedAt/By`. `projectId` is denormalized directly on
the row - the same choice `ProtoRequest` already made for the same reason
(every list query at this level filters by Project).

Created inside `protoRequestService.confirmProtoRequest`'s own transaction,
immediately after `ProtoRequest.confirmedAt` is set - Stage 4's confirm *is*
the "release to the Work Queue" the SOP describes (step 19), not a separate
action.

**5. Delivery-date reconfirmation (step 22) is current state + append-only
history**, the same shape this project has used since `ProjectMember`/
`ProjectMemberHistory` and reused for `TechPack`'s void fields:
`ProtoWork.currentDeliveryDate` is the live value; `ProtoWorkDeliveryConfirmation`
(`protoWorkId, deliveryDate, confirmedById, confirmedAt, notes?`) is the
append-only trail. Only `MERCHANDISER`/`ADMIN` may post one; 409s once the
`ProtoWork` is `COMPLETED`.

**No notification on a routine reconfirmation.** It resets only the
reconfirming Merchandiser's own task clock and creates no one else's task -
the same reasoning ADR 0014 already used to reject notifying Management on
every Tech Pack version upload.

**6. Step 21's "remarks/chat updates" get their own table,
`ProtoWorkUpdate`** (`protoWorkId, authorId, body, createdAt`) - the same
scoped-functional-table shape as `TechPackRemark`, not the generic
`comments` table ADR 0004 already deferred. Open to every Stage 5 process
owner the SOP's role table names for this stage (PMO/Merchandiser/
Engineering) plus ADMIN. No notification on a new update either - the SOP
describes this as a working log for whoever's tracking the work, not a
turn-based review thread like `TechPackRemark`'s Engineering/Designer
exchange, so there's no "whose task just changed" question it answers.

**7. Revised 2026-11-08: once a Proto Work has an assigned Merchandiser,
only that Merchandiser (not any `MERCHANDISER` member of the Project) may
reconfirm the delivery date, post an update, or complete it.** This
reverses the original decision ("workload-tracking metadata, not an
access-control boundary"), which turned out to be wrong in practice: a
Project with two Merchandiser members let the second one act on work that
wasn't theirs, with no record of why they were touching it. The check
(`protoWorkService.assertIsAssignedMerchandiser`) only fires once someone
is actually assigned - a `ProtoWork` still `QUEUED` (`assignedMerchandiserId`
null) skips it entirely, so "nobody's assigned yet" stays a 409 business-
rule failure (from the caller's own check) rather than a 403 blaming
whichever Merchandiser happened to call it. PMO/ADMIN's own actions
(assign, reassign) are untouched; this only restricts the three
Merchandiser-facing writes. A `GET` is still layer-A-only, unrestricted - a
non-assigned member Merchandiser can still *see* the Proto Work, just not
act on it. **`ADMIN` was originally unaffected by this check too (it was
never "assigned" to begin with) - see point 10's 2026-11-10 revision,
which removed that carve-in at the route level instead.**

**8. Completion requires having been assigned first** - `complete` 409s a
`ProtoWork` still `QUEUED`, matching the SOP's own sequencing (assign, then
track, then complete) rather than letting a never-assigned record skip
straight to done.

**9. `ProtoWork` has no stage-level (layer B) restriction of its own -
layer A only**, the identical rule ADR 0013 already set for `ProtoRequest`
("no further stage-level restriction beyond layer A"). Any role that's a
member of (or sees all of) the Project sees its Proto Work the same way it
already sees that Project's Proto Requests.

**10. ADMIN is a carve-in on every new gate, not a carve-out - except the
three Merchandiser-ownership gates point 7 added, revised 2026-11-10.** ADR
0009's "no ADMIN carve-out" is a *named, narrow* exception for two specific
technical sign-off gates (Engineering confirm / Management decide) -
genuine adjudication between independent parties. Most of Slice B isn't
that: PMO assigning a manufacturer or confirming, Finance uploading a PO,
PMO assigning a Merchandiser, are all single-party operational actions, the
same category ADR 0007/0009 already put PMO's "create a Project" in (which
includes ADMIN) - those gates still carve ADMIN in.

**Revised 2026-11-10**, while building Slice B's web UI: `delivery-
confirmations`, `updates`, and `complete` - the three gates point 7 already
tied to *the specifically assigned Merchandiser* - no longer carve ADMIN in
either, at the route level (`protoWorkRoutes`, not inside
`assertIsAssignedMerchandiser`, which ADMIN can no longer reach at all for
these three). Once an action is "this named person's job", not merely
"some PMO/Finance/whoever did it", ADR 0009's own reasoning - sign-off
should reflect a real decision by the party actually responsible, not an
administrative stand-in - applies just as much as it does to Engineering
confirm or Management decide, even though these aren't adjudication between
two parties. If the assigned Merchandiser is unavailable, PMO reassigns
(point 7's reassignment is unrestricted) rather than an admin acting in
their place with no record of why. `PMO`'s own `assign`/reassign action is
untouched - it still carves ADMIN in, since *that* is the single-party
operational action, same as ever.

**11. "My tasks" (ADR 0014) gains three PMO contributions** (a Proto
Request with no manufacturer -> `ASSIGN_MANUFACTURER`; manufacturer + PO
set, not yet confirmed -> `CONFIRM_PROTO_REQUEST`; a `ProtoWork` still
`QUEUED` -> `ASSIGN_MERCHANDISER`) **plus the first tasks FINANCE and
MERCHANDISER have ever had** (`UPLOAD_PO`; `RECONFIRM_DELIVERY_DATE`, gated
by a `DELIVERY_RECONFIRMATION_INTERVAL_DAYS` interval, default 7 days - the
SOP only says "regular intervals", so this is a judgment call. Revised
2026-11-11: moved from a bare constant in `taskService.ts` to
`config.getDeliveryReconfirmationIntervalDays()`, env-configurable like
every other tunable in that module - not parsed from the source document
either way, just one less code change to revisit it now). **ENGINEERING
gets no new task** for Stage 5 despite being named a process owner in the
SOP's role table - no concrete system action is described for them there
(unlike Stage 3's explicit "reviews... confirms"), so adding one would be
inventing a requirement rather than following one.

**12. Five new notification events**, same rule as every existing one
(written inside the triggering service's own transaction, actor excluded,
`ADMIN` never a recipient): manufacturer assigned -> Project's `FINANCE`
members; PO uploaded -> every active `PMO`; Proto Request confirmed (Proto
Work queued) -> every active `PMO`; Proto Work assigned -> that
Merchandiser only; Proto Work completed -> every active `PMO`. The last one
notifies "whose task just changed" even though Slice C's Quality Order
isn't modeled yet to receive it - the same thing ADR 0014 already did for
approve/reject, where the notification exists ahead of the task list entry
it will eventually pair with.

**Added 2026-12-03 (U3): `Task` (ADR 0014) gains `occurredAt` and
`overdue`.** `occurredAt` is the timestamp of whichever event actually
created the task - a Tech Pack's/Project's own `createdAt` for a bare
existence task, a remark's `createdAt` for `ADDRESS_REMARKS`, a version's
`uploadedAt` for `REVIEW_VERSION`, a confirmation's `confirmedAt` for
`DECIDE_VERSION`, a PO attachment's `uploadedAt` for `CONFIRM_PROTO_REQUEST`,
and so on per `taskService`'s own per-type logic - computed server-side so
`MyTasksPage` doesn't re-derive any of this, just sorts by the string it's
given. `overdue` is `true` only for `RECONFIRM_DELIVERY_DATE`: the one task
type the SOP describes as prompted at a deadline (step 22), and the only one
`DELIVERY_RECONFIRMATION_INTERVAL_DAYS` staleness check already exists for -
existing at all already means the interval has passed, so it's always
`true` when present, never computed any other way. `MyTasksPage` sorts
overdue tasks first, then newest-first by `occurredAt` within each group;
no other task type is treated as overdue, since the SOP names no deadline
for any of them.

**Added 2026-12-03 (U4): a business timezone, for "is this delivery date in
the past".** Neither the Stage 4 agreed delivery date
(`confirmProtoRequest`) nor the Stage 5 reconfirmation
(`addDeliveryConfirmation`) previously rejected a past date at all. Both now
require a date strictly after "today" - today itself doesn't count as
"future" either - evaluated against a **business timezone**, not whichever
timezone the process or the browser happens to be in. **The SOP is silent
on which timezone "today" means**; this picks **`Europe/London`** as the
default because **NiTISI operates in the UK** -
`packages/shared-types`' `BUSINESS_TIMEZONE` constant, read by both sides:
the API's `config.getBusinessTimezone()` (env-overridable via
`BUSINESS_TIMEZONE`, validated at boot like every other tunable in that
module) for the check that actually matters, and the web app's
`lib/deliveryDate.ts` for the picker `min`/typed-date UX, which always
validates against the literal constant since it has no way to learn about
a server-side override (not expected to matter in practice - no other
client config is fetched that way either). A date-only value (from
`requireDate`/`<input type="date">`) carries no time-of-day to re-interpret
through a timezone - it already names one unambiguous calendar day - so
it's compared as a bare `YYYY-MM-DD` string against `calendarDateIn`'s
reading of "today," not re-parsed through the timezone itself
(`businessClock.ts`). `Europe/London` itself switches between GMT (UTC+0)
and BST (UTC+1) twice a year; `calendarDateIn`'s `Intl.DateTimeFormat`
handles that automatically, so nothing here has to track the switch dates
itself. This is deliberately **not** applied to `RECONFIRM_DELIVERY_DATE`'s
own staleness check (U3, above): that compares elapsed wall-clock time
against an interval in days, not two calendar dates, so it isn't biased by
which timezone "now" is read in the way a calendar-date comparison would
be - one "what is now" question, two different kinds of check, resolved
once here rather than twice. Boundary-tested in
`apps/api/tests/businessClock.test.ts` with instants where UTC's and
London's calendar dates disagree, in both the BST (summer) and GMT
(winter) halves of the year.

## Consequences

- `Attachment` now has two nullable owner columns (`techPackVersionId`,
  `protoRequestId`); `attachmentService.downloadAttachment` and
  `visibility.ts` each gained a second branch to match -
  `assertProtoRequestPoVisible` mirrors `ProtoRequest`'s own layer-A-only
  rule, deliberately not reusing `assertAttachmentVisible`'s Tech-Pack-
  specific stage logic.
- `notificationService.projectMemberIdsByRole`'s role union gained
  `"FINANCE"` (needed for the manufacturer-assigned event);
  `activeIdsByRole` already supported `"PMO"`, no change needed there.
- `taskService` gained a second judgment-call constant alongside none
  before it - `DELIVERY_RECONFIRMATION_INTERVAL_DAYS` - worth revisiting if
  NiTISI ever states a real interval. (2026-11-11) Moved to
  `config.getDeliveryReconfirmationIntervalDays()` (default 7, validated -
  and now checked at boot in `index.ts`, same as every `assertAuthConfig`
  value - a positive integer); `.env.example` documents the
  `DELIVERY_RECONFIRMATION_INTERVAL_DAYS` override. Still a judgment call,
  just an env-configurable one now, matching the shape every other tunable
  in `config.ts` already uses rather than being the one bare constant left
  in a service file.
- Every new write service follows the lock-then-check-then-write shape
  `techPackReviewService`/`techPackDecisionService` already established
  (`lockById` under `FOR UPDATE` before any business-rule check), so Stage
  4's three progressive writes and Stage 5's assign/complete can't race
  each other or a repeat of themselves.
- Test fixtures needed a deeper FK-respecting teardown than before (a
  TechPack's chain can now run through a confirmed `ProtoRequest` into a
  `ProtoWork` and its own children) - centralized in a new
  `tests/helpers/cleanup.ts` rather than copy-pasted into every file that
  touches this chain, the first time this project has shared test teardown
  logic instead of duplicating it per file.
- `packages/shared-types` gains `ManufacturerMaster`, `ProtoWork`/
  `ProtoWorkStatus`/`ProtoWorkDeliveryConfirmation`/`ProtoWorkUpdate`, the
  Stage 4 fields on `ProtoRequest`, request bodies for every new endpoint,
  and widened `Task`/`TaskType`/`NotificationType` unions.
- (2026-11-08) `protoWorkRepository.findScopeById`'s select widened to carry
  `assignedMerchandiserId`/`status`, so point 7's ownership check and the
  pre-existing visibility check share one query instead of two.
- (2026-11-08) Two sequencing gaps closed, both found while verifying the
  checks above manually: `protoRequestService.uploadPo` didn't require a
  manufacturer to be assigned first (the SOP's own step order, 15-16 before
  17, was described in this ADR's prose but never actually enforced in
  code); `protoWorkService.addUpdate` had no `COMPLETED` guard at all, so a
  chat update could be posted on work that was already done. Both now 400/
  409 respectively, matching every other Stage 4/5 precondition.
- (2026-11-10) `manufacturerService.requireActiveManufacturer` now throws
  `ValidationError` (400), not `ConflictError` (409) - found while building
  the web UI's manufacturer picker and noticing it didn't match
  `protoWorkService.assignMerchandiser`'s equivalent check ("Only an active
  user can be assigned to a Proto Work", already 400). Assigning a
  deactivated Manufacturer and assigning a deactivated User are the same
  kind of mistake (a caller referencing an inactive id), so they get the
  same status code now. `apps/api/tests/protoWork.test.ts`'s "deactivated
  manufacturer" test updated to expect 400.
- (2026-11-10) Web UI: the merchandiser-assign picker (`AssignMerchandiserControl`)
  now shows each candidate's active (`ASSIGNED`, not yet `COMPLETED`) Proto
  Work count, computed client-side from `GET /proto-work?status=ASSIGNED`
  with no `projectId` filter (PMO/ADMIN are see-all, so this is a genuinely
  system-wide count, not a per-Project one) - the SOP's own step 20 says to
  consider workload when assigning; this makes that concrete instead of a
  blind pick, no API change needed since the data already existed. When a
  Project has no active Merchandiser member at all, the control now links to
  that Project's Team section instead of a dead end - see the alternative
  below for why this wasn't instead "auto-add whoever gets assigned as a
  member". This client-side aggregation (and the Work Queue's "Mine" filter,
  same idea) depends on `GET /proto-work` staying unpaginated, like every
  other SOP list endpoint except `/me/notifications` - confirmed, and pinned
  down by a new test (`apps/api/tests/protoWork.test.ts`, "GET /proto-work is
  not paginated") that creates rows past a typical page size and asserts all
  of them come back, so an unnoticed future change there would fail loudly
  on the API side rather than quietly undercounting in the UI.
- (2026-11-10) `protoWorkRoutes`'s `requireRole` calls for
  `delivery-confirmations`/`updates`/`complete` dropped `"ADMIN"` from their
  role lists (point 10's revision) - found while building Slice B's web UI,
  when matching the UI's permission functions to the API 1:1 raised the
  question of whether the original carve-in was actually the right call for
  gates point 7 had just made ownership-restricted. `apps/api/tests/
  protoWork.test.ts`'s three "forbids" tables for these routes gained
  `"ADMIN"`, labelled with the revision date so a future reader doesn't
  mistake it for an oversight. No change to `assertIsAssignedMerchandiser`
  itself (ADMIN already can't reach it) - only its doc comment, and the
  `assign` route/gate, which is unaffected.

### Endpoint x role matrix

ADMIN included on every write below *except* the three starred rows
(revised 2026-11-10, point 10); omitted from the table for width. Reads are
layer A only (point 9). `MERCHANDISER` in the three starred rows means *the
Merchandiser assigned to this Proto Work*, once one is assigned (point 7) -
a different `MERCHANDISER` who is only a Project member gets 403 there, not
the 201 the column implies for the assignee; `ADMIN` gets 403 there too,
unlike every other row.

| Endpoint | PMO | FINANCE | ENGINEERING | MERCHANDISER | PRODUCT_DESIGNER/MANAGEMENT | non-member |
|---|---|---|---|---|---|---|
| `GET /manufacturers`, `POST`, `PATCH`, `.../deactivate`, `.../reactivate` | 200/201 | 403 | 403 | 403 | 403 | n/a |
| `POST /proto-requests/:id/manufacturer` | 201 | 403 | 403 | 403 | 403 | 404 |
| `POST /proto-requests/:id/po` (400 if no manufacturer assigned yet) | 403 | 201 | 403 | 403 | 403 | 404 |
| `POST /proto-requests/:id/confirm` | 201 | 403 | 403 | 403 | 403 | 404 |
| `GET /proto-work`, `GET /proto-work/:id` | all | member-filtered | member-filtered | member-filtered | member-filtered (MANAGEMENT: all) | excluded/404 |
| `POST /proto-work/:id/assign` | 201 | 403 | 403 | 403 | 403 | 404 |
| `POST /proto-work/:id/delivery-confirmations`* | 403 | 403 | 403 | 201 | 403 | 404 |
| `POST /proto-work/:id/updates`* | 201 | 403 | 201 | 201 | 403 | 404 |
| `POST /proto-work/:id/complete`* | 403 | 403 | 403 | 201 | 403 | 404 |
| `GET /attachments/:id/download` (a PO) | 200 | 200 | 200 | 200 | 200 | 404 |

## Alternatives considered

- **A status enum on `ProtoRequest`** (`DRAFT`/`MANUFACTURER_ASSIGNED`/
  `PO_UPLOADED`/`CONFIRMED`) instead of nullable fields plus `confirmedAt` -
  rejected for the same reason ADR 0006 rejected one on `TechPack`: it drops
  who did each step and when, which the nullable-fields-plus-timestamps
  shape keeps for free as plain column reads.
- **Reusing `TechPackRemark`'s table for `ProtoWorkUpdate`** via a second
  nullable FK - rejected; different entity, and the existing "new owner
  column per new attachable thing" precedent (`Attachment`) together with
  ADR 0004's "no generic comments table" stance both point at a dedicated
  table, not a shared one with two optional parents.
- **A `code` for `ManufacturerMaster`** for consistency with every other
  SOP record - rejected per point 1: the SOP's own traceability table
  doesn't list one for Manufacturer, and master data that isn't part of the
  stage-to-stage ID chain doesn't need one just for symmetry.
- **Restricting Proto Work writes to the specifically assigned
  Merchandiser** - this ADR's *original* stance (no existing SOP role/action
  elsewhere in the codebase worked that way, e.g. Tech Pack confirmation
  isn't tied to a specific assigned Engineer). Reversed 2026-11-08 per point
  7: unlike Tech Pack confirmation, a Proto Work's assignment is a real,
  one-to-one "this is whose job it is" relationship the SOP's own Work Queue
  step establishes, not incidental project membership - a second Merchandiser
  acting on someone else's assignment is a real problem this domain doesn't
  have an analogue for elsewhere.
- **Notifying on a routine delivery-date reconfirmation** (so PMO always
  knows the latest date) - rejected per point 5, same reasoning ADR 0014
  already applied to version-upload noise for Management.
- **A `GET /manufacturers` open to any authenticated SOP role** (so e.g.
  Finance could see who they're dealing with) - rejected; the assigned
  manufacturer's own details already travel on the Proto Request response
  itself for anyone who can see that record, so there's no real need for
  Finance/Merchandiser/Engineering to browse the full roster, and keeping it
  PMO/ADMIN-only matches ADR 0013 point 6's narrow-picker precedent.
- **Auto-adding whoever PMO assigns to a Proto Work as a Project member**
  (recorded in `ProjectMemberHistory` like any other add), instead of
  requiring them to already be one - considered 2026-11-10 while building
  the Work Queue UI, where an empty candidate list (no Merchandiser member
  yet) is a real dead end for PMO otherwise. Rejected: membership is this
  project's access-control boundary (ADR 0013), and every existing way of
  granting it is a deliberate, visible `POST /projects/:id/members` call -
  making it a side effect of an unrelated action (assigning a Proto Work)
  would grant Project-wide visibility invisibly, the kind of implicit
  consequence this project has otherwise avoided (e.g. a rejected Tech Pack
  gets a new TechPack number rather than a silent file swap). Chose the
  cheaper fix instead: the picker links to the Team section when it's empty,
  so PMO adds the member explicitly, same as always, then comes back.
- **Keeping ADMIN as a carve-in on `delivery-confirmations`/`updates`/
  `complete`** (this ADR's original point 10 stance) - reconsidered
  2026-11-10 while building the web UI, where matching the UI's permission
  functions to the API's gates 1:1 surfaced the question directly. Rejected
  in favor of removing it: point 7 already made these three "this specific
  person's job", not a generic operational action any PMO/Finance-shaped
  role could stand in for - closer to ADR 0009's adjudication gates than to
  the rest of Slice B's single-party actions, even though no two parties are
  adjudicating here. An admin quietly completing someone else's assigned
  work, with no record of why, is exactly the kind of silent stand-in this
  project has otherwise avoided; PMO reassigning is the visible equivalent.
- **The browser's own local timezone, or each user's individually, for
  "today" (U4)** - considered since it needs no shared constant at all.
  Rejected: a delivery date is a fact about the business's manufacturing
  schedule, not about whoever happens to be looking at it - two PMOs in
  different timezones confirming the same date on the same day shouldn't
  get different accept/reject answers, and the API's own rejection (the
  check that actually matters) has no browser timezone to read in the first
  place. A single business timezone, read in the same way by both sides,
  avoids that.
- **UTC for "today" (U4)**, on the reasoning that it's always unambiguous
  and needs no IANA zone data - rejected because it answers a different
  question than the one being asked. "Today" here means the business's own
  calendar day, and UTC is just as arbitrary a choice as any other zone for
  that purpose; `Europe/London` was picked instead because NiTISI operates
  in the UK, not because UTC was unworkable on technical grounds.
