-- CreateEnum
CREATE TYPE "proto_work_assignment_action" AS ENUM ('ASSIGNED', 'UNASSIGNED');

-- AlterEnum
ALTER TYPE "notification_type" ADD VALUE 'PROTO_WORK_REASSIGNMENT_NEEDED';

-- CreateTable (ADR 0019, N8): append-only, paired with ProtoWork's own
-- assignedMerchandiserId/At/By current-state columns - see the schema
-- comment. Written on every real assignment (ASSIGNED) and on a forced
-- deactivation's reset back to QUEUED (UNASSIGNED).
CREATE TABLE "proto_work_assignment_history" (
    "id" UUID NOT NULL,
    "proto_work_id" UUID NOT NULL,
    "merchandiser_id" UUID NOT NULL,
    "action" "proto_work_assignment_action" NOT NULL,
    "by" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proto_work_assignment_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable (ADR 0019, N8): the audit record for "Deactivate anyway" -
-- an ADMIN deactivating a user despite the consequences the ConfirmDialog
-- just showed them. `consequences` is that same rendered summary, a
-- point-in-time snapshot, not a live-joined view.
CREATE TABLE "forced_deactivations" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "deactivated_by" UUID NOT NULL,
    "deactivated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consequences" TEXT NOT NULL,

    CONSTRAINT "forced_deactivations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "proto_work_assignment_history_proto_work_id_idx" ON "proto_work_assignment_history"("proto_work_id");

-- CreateIndex
CREATE INDEX "forced_deactivations_user_id_idx" ON "forced_deactivations"("user_id");

-- AddForeignKey
ALTER TABLE "proto_work_assignment_history" ADD CONSTRAINT "proto_work_assignment_history_proto_work_id_fkey" FOREIGN KEY ("proto_work_id") REFERENCES "proto_work"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proto_work_assignment_history" ADD CONSTRAINT "proto_work_assignment_history_merchandiser_id_fkey" FOREIGN KEY ("merchandiser_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proto_work_assignment_history" ADD CONSTRAINT "proto_work_assignment_history_by_fkey" FOREIGN KEY ("by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forced_deactivations" ADD CONSTRAINT "forced_deactivations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forced_deactivations" ADD CONSTRAINT "forced_deactivations_deactivated_by_fkey" FOREIGN KEY ("deactivated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
