-- Ajuste de saldo da dívida vira um registro no histórico (sem lançamento de dinheiro)
ALTER TYPE "DebtPaymentKind" ADD VALUE 'ADJUSTMENT';

ALTER TABLE "debt_payments" ALTER COLUMN "transaction_id" DROP NOT NULL;