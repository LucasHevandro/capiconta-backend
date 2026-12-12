-- AlterEnum
ALTER TYPE "PayslipItemMode" ADD VALUE 'INSS';
ALTER TYPE "PayslipItemMode" ADD VALUE 'IRRF';

-- AlterTable
ALTER TABLE "recurrences" ADD COLUMN "tax_dependents" INTEGER NOT NULL DEFAULT 0;