-- AlterTable
ALTER TABLE "users" ADD COLUMN "monthly_summary" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "summary_sent_for" TEXT;