/*
  Warnings:

  - You are about to drop the column `extra` on the `debt_payments` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[renegotiated_from_id]` on the table `debts` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "DebtPaymentKind" AS ENUM ('REGULAR', 'EXTRA', 'DOWN_PAYMENT', 'PAYOFF');

-- AlterTable
ALTER TABLE "debt_payments" DROP COLUMN "extra",
ADD COLUMN     "kind" "DebtPaymentKind" NOT NULL DEFAULT 'REGULAR';

-- AlterTable
ALTER TABLE "debts" ADD COLUMN     "account_id" TEXT,
ADD COLUMN     "category_id" TEXT,
ADD COLUMN     "first_due_date" DATE,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "renegotiated_from_id" TEXT;

-- CreateTable
CREATE TABLE "debt_installments" (
    "id" TEXT NOT NULL,
    "debt_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "due_date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "payment_id" TEXT,

    CONSTRAINT "debt_installments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "debt_installments_payment_id_key" ON "debt_installments"("payment_id");

-- CreateIndex
CREATE INDEX "debt_installments_debt_id_due_date_idx" ON "debt_installments"("debt_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "debt_installments_debt_id_number_key" ON "debt_installments"("debt_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "debts_renegotiated_from_id_key" ON "debts"("renegotiated_from_id");

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_renegotiated_from_id_fkey" FOREIGN KEY ("renegotiated_from_id") REFERENCES "debts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "debt_installments" ADD CONSTRAINT "debt_installments_debt_id_fkey" FOREIGN KEY ("debt_id") REFERENCES "debts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "debt_installments" ADD CONSTRAINT "debt_installments_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "debt_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
