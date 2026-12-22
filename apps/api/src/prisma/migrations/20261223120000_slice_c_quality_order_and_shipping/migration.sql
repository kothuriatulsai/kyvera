-- CreateEnum
CREATE TYPE "qa_inspection_result" AS ENUM ('PASS', 'FAIL');

-- CreateEnum
CREATE TYPE "quality_order_status" AS ENUM ('AWAITING_QA', 'INSPECTED', 'SUBMITTED', 'REWORK', 'APPROVED');

-- CreateEnum
CREATE TYPE "quality_order_rework_trigger" AS ENUM ('INSPECTION_FAILED', 'PRODUCT_DESIGNER_REJECTED', 'PMO_REJECTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "notification_type" ADD VALUE 'QUALITY_ORDER_SUBMITTED';
ALTER TYPE "notification_type" ADD VALUE 'QUALITY_ORDER_REWORK';
ALTER TYPE "notification_type" ADD VALUE 'QUALITY_ORDER_APPROVED';
ALTER TYPE "notification_type" ADD VALUE 'SHIPPING_COMPLETED';
ALTER TYPE "notification_type" ADD VALUE 'MERCHANDISER_REASSIGNMENT_NEEDED';

-- Hand-edited (ADR 0006/0020): the two new per-prefix sequences must exist
-- before the quality_orders.code / shipping.code column defaults below
-- reference them. format_code() itself already exists (Slice A's migration).
CREATE SEQUENCE "qo_code_seq";
CREATE SEQUENCE "shp_code_seq";

-- AlterTable
ALTER TABLE "attachments" ADD COLUMN     "quality_order_id" UUID,
ADD COLUMN     "quality_order_round" INTEGER;

-- CreateTable
CREATE TABLE "qa_resource_masters" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "contact_name" TEXT,
    "contact_email" TEXT,
    "contact_phone" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "name_key" TEXT NOT NULL,
    "contact_email_key" TEXT,

    CONSTRAINT "qa_resource_masters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quality_orders" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL DEFAULT format_code('QO'::text, nextval('qo_code_seq'::regclass)),
    "project_id" UUID NOT NULL,
    "proto_work_id" UUID,
    "bulk_work_id" UUID,
    "status" "quality_order_status" NOT NULL DEFAULT 'AWAITING_QA',
    "current_round" INTEGER NOT NULL DEFAULT 1,
    "assigned_merchandiser_id" UUID,
    "merchandiser_assigned_at" TIMESTAMP(3),
    "merchandiser_assigned_by" UUID,
    "qa_resource_id" UUID,
    "qa_resource_assigned_at" TIMESTAMP(3),
    "qa_resource_assigned_by" UUID,
    "inspection_result" "qa_inspection_result",
    "inspection_notes" TEXT,
    "inspection_entered_at" TIMESTAMP(3),
    "inspection_entered_by" UUID,
    "submitted_at" TIMESTAMP(3),
    "submitted_by" UUID,
    "product_designer_decision" "approval_decision",
    "product_designer_decided_at" TIMESTAMP(3),
    "product_designer_decided_by" UUID,
    "product_designer_notes" TEXT,
    "pmo_decision" "approval_decision",
    "pmo_decided_at" TIMESTAMP(3),
    "pmo_decided_by" UUID,
    "pmo_notes" TEXT,
    "rework_expected_reinspection_date" DATE,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quality_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quality_order_review_history" (
    "id" UUID NOT NULL,
    "quality_order_id" UUID NOT NULL,
    "round_number" INTEGER NOT NULL,
    "qa_resource_id" UUID,
    "qa_resource_assigned_at" TIMESTAMP(3),
    "qa_resource_assigned_by" UUID,
    "inspection_result" "qa_inspection_result",
    "inspection_notes" TEXT,
    "inspection_entered_at" TIMESTAMP(3),
    "inspection_entered_by" UUID,
    "submitted_at" TIMESTAMP(3),
    "submitted_by" UUID,
    "product_designer_decision" "approval_decision",
    "product_designer_decided_at" TIMESTAMP(3),
    "product_designer_decided_by" UUID,
    "product_designer_notes" TEXT,
    "pmo_decision" "approval_decision",
    "pmo_decided_at" TIMESTAMP(3),
    "pmo_decided_by" UUID,
    "pmo_notes" TEXT,
    "rework_expected_reinspection_date" DATE,
    "rework_trigger" "quality_order_rework_trigger" NOT NULL,
    "rework_reason" TEXT,
    "rework_closed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rework_closed_by" UUID NOT NULL,

    CONSTRAINT "quality_order_review_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quality_order_updates" (
    "id" UUID NOT NULL,
    "quality_order_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quality_order_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quality_order_merchandiser_assignment_history" (
    "id" UUID NOT NULL,
    "quality_order_id" UUID NOT NULL,
    "merchandiser_id" UUID NOT NULL,
    "reassigned_by" UUID NOT NULL,
    "reassigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quality_order_merchandiser_assignment_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipping" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL DEFAULT format_code('SHP'::text, nextval('shp_code_seq'::regclass)),
    "project_id" UUID NOT NULL,
    "quality_order_id" UUID NOT NULL,
    "courier" TEXT,
    "tracking_number" TEXT,
    "expected_delivery_date" DATE,
    "completed_at" TIMESTAMP(3),
    "completed_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipping_pkey" PRIMARY KEY ("id")
);

-- Hand-edited (ADR 0006/0020): tie each new sequence's lifetime to the
-- column it generates codes for, same reasoning as every existing
-- *_code_seq - so TRUNCATE ... RESTART IDENTITY resets it and dropping the
-- table drops it rather than leaving it orphaned.
ALTER SEQUENCE "qo_code_seq" OWNED BY "quality_orders"."code";
ALTER SEQUENCE "shp_code_seq" OWNED BY "shipping"."code";

-- Hand-edited (ADR 0020 point 5, Bulk-readiness): exactly one of
-- proto_work_id/bulk_work_id is ever set - Prisma has no native primitive
-- for a CHECK constraint, same "opaque to Prisma's own diffing" category as
-- the dbgenerated() sequence defaults above. bulk_work_id has no foreign key
-- yet (BulkWork isn't a table - Slice D) and is always NULL today, so this
-- constraint currently only re-states "proto_work_id is NOT NULL", but it's
-- already in place at the database level for when Slice D starts populating
-- bulk_work_id instead.
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_exactly_one_source" CHECK (("proto_work_id" IS NOT NULL) <> ("bulk_work_id" IS NOT NULL));

-- CreateIndex
CREATE UNIQUE INDEX "qa_resource_masters_name_key_key" ON "qa_resource_masters"("name_key");

-- CreateIndex
CREATE UNIQUE INDEX "qa_resource_masters_contact_email_key_key" ON "qa_resource_masters"("contact_email_key");

-- CreateIndex
CREATE UNIQUE INDEX "quality_orders_code_key" ON "quality_orders"("code");

-- CreateIndex
CREATE UNIQUE INDEX "quality_orders_proto_work_id_key" ON "quality_orders"("proto_work_id");

-- CreateIndex
CREATE UNIQUE INDEX "quality_orders_bulk_work_id_key" ON "quality_orders"("bulk_work_id");

-- CreateIndex
CREATE INDEX "quality_orders_project_id_idx" ON "quality_orders"("project_id");

-- CreateIndex
CREATE INDEX "quality_order_review_history_quality_order_id_idx" ON "quality_order_review_history"("quality_order_id");

-- CreateIndex
CREATE INDEX "quality_order_updates_quality_order_id_idx" ON "quality_order_updates"("quality_order_id");

-- CreateIndex
CREATE INDEX "quality_order_merchandiser_assignment_history_quality_order_idx" ON "quality_order_merchandiser_assignment_history"("quality_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "shipping_code_key" ON "shipping"("code");

-- CreateIndex
CREATE UNIQUE INDEX "shipping_quality_order_id_key" ON "shipping"("quality_order_id");

-- CreateIndex
CREATE INDEX "shipping_project_id_idx" ON "shipping"("project_id");

-- CreateIndex
CREATE INDEX "attachments_quality_order_id_idx" ON "attachments"("quality_order_id");

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_quality_order_id_fkey" FOREIGN KEY ("quality_order_id") REFERENCES "quality_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_resource_masters" ADD CONSTRAINT "qa_resource_masters_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_proto_work_id_fkey" FOREIGN KEY ("proto_work_id") REFERENCES "proto_work"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_assigned_merchandiser_id_fkey" FOREIGN KEY ("assigned_merchandiser_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_merchandiser_assigned_by_fkey" FOREIGN KEY ("merchandiser_assigned_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_qa_resource_id_fkey" FOREIGN KEY ("qa_resource_id") REFERENCES "qa_resource_masters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_qa_resource_assigned_by_fkey" FOREIGN KEY ("qa_resource_assigned_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_inspection_entered_by_fkey" FOREIGN KEY ("inspection_entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_submitted_by_fkey" FOREIGN KEY ("submitted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_product_designer_decided_by_fkey" FOREIGN KEY ("product_designer_decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_orders" ADD CONSTRAINT "quality_orders_pmo_decided_by_fkey" FOREIGN KEY ("pmo_decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_review_history" ADD CONSTRAINT "quality_order_review_history_quality_order_id_fkey" FOREIGN KEY ("quality_order_id") REFERENCES "quality_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_review_history" ADD CONSTRAINT "quality_order_review_history_qa_resource_id_fkey" FOREIGN KEY ("qa_resource_id") REFERENCES "qa_resource_masters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_review_history" ADD CONSTRAINT "quality_order_review_history_qa_resource_assigned_by_fkey" FOREIGN KEY ("qa_resource_assigned_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_review_history" ADD CONSTRAINT "quality_order_review_history_inspection_entered_by_fkey" FOREIGN KEY ("inspection_entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_review_history" ADD CONSTRAINT "quality_order_review_history_submitted_by_fkey" FOREIGN KEY ("submitted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_review_history" ADD CONSTRAINT "quality_order_review_history_product_designer_decided_by_fkey" FOREIGN KEY ("product_designer_decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_review_history" ADD CONSTRAINT "quality_order_review_history_pmo_decided_by_fkey" FOREIGN KEY ("pmo_decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_review_history" ADD CONSTRAINT "quality_order_review_history_rework_closed_by_fkey" FOREIGN KEY ("rework_closed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_updates" ADD CONSTRAINT "quality_order_updates_quality_order_id_fkey" FOREIGN KEY ("quality_order_id") REFERENCES "quality_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_updates" ADD CONSTRAINT "quality_order_updates_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_merchandiser_assignment_history" ADD CONSTRAINT "quality_order_merchandiser_assignment_history_quality_orde_fkey" FOREIGN KEY ("quality_order_id") REFERENCES "quality_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_merchandiser_assignment_history" ADD CONSTRAINT "quality_order_merchandiser_assignment_history_merchandiser_fkey" FOREIGN KEY ("merchandiser_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_order_merchandiser_assignment_history" ADD CONSTRAINT "quality_order_merchandiser_assignment_history_reassigned_b_fkey" FOREIGN KEY ("reassigned_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipping" ADD CONSTRAINT "shipping_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipping" ADD CONSTRAINT "shipping_quality_order_id_fkey" FOREIGN KEY ("quality_order_id") REFERENCES "quality_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipping" ADD CONSTRAINT "shipping_completed_by_fkey" FOREIGN KEY ("completed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
