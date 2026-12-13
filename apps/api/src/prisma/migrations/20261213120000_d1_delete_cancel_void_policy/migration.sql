-- AlterEnum
ALTER TYPE "project_status" ADD VALUE 'CANCELLED';

-- AlterEnum
ALTER TYPE "notification_type" ADD VALUE 'PROJECT_CANCELLED';

-- AlterTable (ADR 0018, D1): generalizes TechPack's void shape to Project.
ALTER TABLE "projects" ADD COLUMN     "cancel_reason" TEXT,
ADD COLUMN     "cancelled_by" UUID,
ADD COLUMN     "cancelled_at" TIMESTAMP(3);

-- AlterTable (ADR 0018, D1): soft-delete for remarks - nothing references a
-- remark, so there's no FK to police it; the row/author/timestamp stay,
-- only the rendered body is replaced.
ALTER TABLE "tech_pack_remarks" ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "deleted_by" UUID;

-- AlterTable (ADR 0018, N5 #37): case/whitespace-insensitive uniqueness as
-- real maintained columns, not a Postgres expression index.
ALTER TABLE "manufacturer_masters" ADD COLUMN     "name_key" TEXT,
ADD COLUMN     "contact_email_key" TEXT;

-- Backfill the two new columns for any pre-existing rows before either is
-- made NOT NULL / unique below.
UPDATE "manufacturer_masters"
SET "name_key" = lower(trim(both from "name")),
    "contact_email_key" = CASE WHEN "contact_email" IS NOT NULL THEN lower(trim(both from "contact_email")) ELSE NULL END;

-- Hand-written (ADR 0018, N5 #37): fail loudly, naming every offending row,
-- rather than letting the CREATE UNIQUE INDEX below surface Postgres's own
-- "could not create unique index" error, which doesn't name anything.
-- Resolve any failure here with
-- apps/api/src/prisma/merge-duplicate-manufacturers.ts before re-running
-- this migration.
DO $$
DECLARE
  name_dupes TEXT;
  email_dupes TEXT;
BEGIN
  SELECT string_agg(format('%L: %s', d.name_key, d.members), '; ')
  INTO name_dupes
  FROM (
    SELECT "name_key", string_agg(id::text || ' (' || "name" || ')', ', ') AS members
    FROM "manufacturer_masters"
    GROUP BY "name_key"
    HAVING count(*) > 1
  ) d;

  IF name_dupes IS NOT NULL THEN
    RAISE EXCEPTION 'Duplicate ManufacturerMaster name(s) found, cannot add the unique constraint: %. Run apps/api/src/prisma/merge-duplicate-manufacturers.ts first.', name_dupes;
  END IF;

  SELECT string_agg(format('%L: %s', d.contact_email_key, d.members), '; ')
  INTO email_dupes
  FROM (
    SELECT "contact_email_key", string_agg(id::text || ' (' || "name" || ')', ', ') AS members
    FROM "manufacturer_masters"
    WHERE "contact_email_key" IS NOT NULL
    GROUP BY "contact_email_key"
    HAVING count(*) > 1
  ) d;

  IF email_dupes IS NOT NULL THEN
    RAISE EXCEPTION 'Duplicate ManufacturerMaster contactEmail(s) found, cannot add the unique constraint: %. Run apps/api/src/prisma/merge-duplicate-manufacturers.ts first.', email_dupes;
  END IF;
END $$;

ALTER TABLE "manufacturer_masters" ALTER COLUMN "name_key" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "manufacturer_masters_name_key_key" ON "manufacturer_masters"("name_key");

-- CreateIndex
CREATE UNIQUE INDEX "manufacturer_masters_contact_email_key_key" ON "manufacturer_masters"("contact_email_key");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tech_pack_remarks" ADD CONSTRAINT "tech_pack_remarks_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
