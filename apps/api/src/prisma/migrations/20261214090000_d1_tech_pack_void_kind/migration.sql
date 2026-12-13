-- CreateEnum
CREATE TYPE "tech_pack_void_kind" AS ENUM ('REJECTED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "notification_type" ADD VALUE 'TECH_PACK_CANCELLED';

-- AlterTable (ADR 0018, D1): disambiguates the two ways a TechPack can be
-- voided - see the schema comment. Added nullable, then backfilled, because
-- every existing voided row predates this column and was always a
-- rejection - the standalone cancel action this migration is for didn't
-- exist before now.
ALTER TABLE "tech_packs" ADD COLUMN     "voided_via" "tech_pack_void_kind";

UPDATE "tech_packs" SET "voided_via" = 'REJECTED' WHERE "voided_at" IS NOT NULL AND "voided_via" IS NULL;
