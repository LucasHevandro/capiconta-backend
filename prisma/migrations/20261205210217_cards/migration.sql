-- AlterEnum
ALTER TYPE "AccountType" ADD VALUE 'CREDIT_CARD';

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "closing_day" INTEGER,
ADD COLUMN     "color" TEXT,
ADD COLUMN     "credit_limit" DECIMAL(14,2),
ADD COLUMN     "due_day" INTEGER,
ADD COLUMN     "payment_account_id" TEXT;

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN     "installment_group_id" TEXT,
ADD COLUMN     "installment_number" INTEGER,
ADD COLUMN     "installment_total" INTEGER,
ADD COLUMN     "invoice_month" TEXT;

-- CreateIndex
CREATE INDEX "transactions_account_id_invoice_month_idx" ON "transactions"("account_id", "invoice_month");

-- CreateIndex
CREATE INDEX "transactions_installment_group_id_idx" ON "transactions"("installment_group_id");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_payment_account_id_fkey" FOREIGN KEY ("payment_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
