-- ADR 0020: Stage 6's auto-create (protoWorkService.completeProtoWork) only
-- fires from that service call going forward - a ProtoWork already
-- COMPLETED before this feature existed would otherwise stay stranded at
-- the end of Stage 5 forever, with no QualityOrder ever created for it.
-- Backfills one QualityOrder (AWAITING_QA - every column's own default,
-- left unset here) per such ProtoWork, assignedMerchandiserId copied from
-- the ProtoWork's own assignment (guaranteed non-null: completeProtoWork
-- already requires status != 'QUEUED', i.e. already ASSIGNED, before it
-- lets a ProtoWork become COMPLETED). `code`/`status`/`current_round`/
-- `created_at` are all left to their own column defaults, same as the
-- live `completeProtoWork` path. No schema change - the table already
-- exists; this migration carries only this one-time backfill statement.
--
-- Idempotent by construction (`NOT EXISTS`), not just by convention: a
-- second run inserts zero rows, since every ProtoWork it would have
-- matched already has the QualityOrder the first run created, and the
-- `quality_orders_proto_work_id_key` unique index is the backstop if two
-- runs ever raced.
INSERT INTO "quality_orders" ("id", "project_id", "proto_work_id", "assigned_merchandiser_id")
SELECT gen_random_uuid(), pw.project_id, pw.id, pw.assigned_merchandiser_id
FROM "proto_work" pw
WHERE pw.status = 'COMPLETED'
  AND NOT EXISTS (SELECT 1 FROM "quality_orders" qo WHERE qo.proto_work_id = pw.id);
