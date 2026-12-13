-- CreateEnum
CREATE TYPE "project_status_history_action" AS ENUM ('CANCELLED', 'REOPENED');

-- AlterEnum
ALTER TYPE "notification_type" ADD VALUE 'PROJECT_REOPENED';

-- CreateTable (ADR 0018, D1): paired with Project's own cancel columns as
-- the append-only log - see the schema comment.
CREATE TABLE "project_status_history" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "action" "project_status_history_action" NOT NULL,
    "reason" TEXT NOT NULL,
    "by" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "project_status_history_project_id_idx" ON "project_status_history"("project_id");

-- AddForeignKey
ALTER TABLE "project_status_history" ADD CONSTRAINT "project_status_history_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_status_history" ADD CONSTRAINT "project_status_history_by_fkey" FOREIGN KEY ("by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
