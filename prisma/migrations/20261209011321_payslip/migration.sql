-- CreateEnum
CREATE TYPE "RecurrenceKind" AS ENUM ('SIMPLE', 'PAYSLIP');

-- CreateEnum
CREATE TYPE "PayslipItemKind" AS ENUM ('EARNING', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "PayslipItemMode" AS ENUM ('FIXED', 'PERCENT', 'VARIABLE');

-- AlterEnum
ALTER TYPE "DebtPaymentKind" ADD VALUE 'PAYROLL';

-- AlterTable
ALTER TABLE "recurrences" ADD COLUMN     "kind" "RecurrenceKind" NOT NULL DEFAULT 'SIMPLE';

-- CreateTable
CREATE TABLE "recurrence_items" (
    "id" TEXT NOT NULL,
    "recurrence_id" TEXT NOT NULL,
    "kind" "PayslipItemKind" NOT NULL,
    "mode" "PayslipItemMode" NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(14,2),
    "percent" DECIMAL(7,4),
    "debt_id" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "recurrence_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_lines" (
    "id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "recurrence_item_id" TEXT,
    "kind" "PayslipItemKind" NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "debt_payment_id" TEXT,

    CONSTRAINT "payslip_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recurrence_items_recurrence_id_idx" ON "recurrence_items"("recurrence_id");

-- CreateIndex
CREATE INDEX "recurrence_items_debt_id_idx" ON "recurrence_items"("debt_id");

-- CreateIndex
CREATE UNIQUE INDEX "payslip_lines_debt_payment_id_key" ON "payslip_lines"("debt_payment_id");

-- CreateIndex
CREATE INDEX "payslip_lines_transaction_id_idx" ON "payslip_lines"("transaction_id");

-- CreateIndex
CREATE INDEX "payslip_lines_recurrence_item_id_idx" ON "payslip_lines"("recurrence_item_id");

-- AddForeignKey
ALTER TABLE "recurrence_items" ADD CONSTRAINT "recurrence_items_recurrence_id_fkey" FOREIGN KEY ("recurrence_id") REFERENCES "recurrences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_items" ADD CONSTRAINT "recurrence_items_debt_id_fkey" FOREIGN KEY ("debt_id") REFERENCES "debts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_recurrence_item_id_fkey" FOREIGN KEY ("recurrence_item_id") REFERENCES "recurrence_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_debt_payment_id_fkey" FOREIGN KEY ("debt_payment_id") REFERENCES "debt_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
