-- AlterEnum
ALTER TYPE "AccountType" ADD VALUE 'INVESTMENT';

-- CreateEnum
CREATE TYPE "InvestmentKind" AS ENUM ('FIXED_INCOME', 'STOCK', 'REIT', 'ETF', 'CRYPTO');

-- CreateEnum
CREATE TYPE "FixedIncomeIndexer" AS ENUM ('CDI', 'IPCA', 'PREFIXED');

-- CreateEnum
CREATE TYPE "InvestmentOperationKind" AS ENUM ('BUY', 'SELL');

-- CreateEnum
CREATE TYPE "InvestmentIncomeKind" AS ENUM ('DIVIDEND', 'JCP', 'REIT_INCOME');

-- CreateTable
CREATE TABLE "investments" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" "InvestmentKind" NOT NULL,
    "name" TEXT NOT NULL,
    "ticker" TEXT,
    "issuer" TEXT,
    "indexer" "FixedIncomeIndexer",
    "rate" DECIMAL(9,4),
    "maturity_date" DATE,
    "tax_exempt" BOOLEAN NOT NULL DEFAULT false,
    "goal_id" TEXT,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "investments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "investment_operations" (
    "id" TEXT NOT NULL,
    "investment_id" TEXT NOT NULL,
    "kind" "InvestmentOperationKind" NOT NULL,
    "date" DATE NOT NULL,
    "quantity" DECIMAL(24,8),
    "price" DECIMAL(18,8),
    "fees" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(14,2) NOT NULL,
    "transaction_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "investment_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "investment_incomes" (
    "id" TEXT NOT NULL,
    "investment_id" TEXT NOT NULL,
    "kind" "InvestmentIncomeKind" NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "transaction_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "investment_incomes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "investments_user_id_archived_idx" ON "investments"("user_id", "archived");

-- CreateIndex
CREATE INDEX "investments_goal_id_idx" ON "investments"("goal_id");

-- CreateIndex
CREATE UNIQUE INDEX "investment_operations_transaction_id_key" ON "investment_operations"("transaction_id");

-- CreateIndex
CREATE INDEX "investment_operations_investment_id_date_idx" ON "investment_operations"("investment_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "investment_incomes_transaction_id_key" ON "investment_incomes"("transaction_id");

-- CreateIndex
CREATE INDEX "investment_incomes_investment_id_date_idx" ON "investment_incomes"("investment_id", "date");

-- AddForeignKey
ALTER TABLE "investments" ADD CONSTRAINT "investments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investments" ADD CONSTRAINT "investments_goal_id_fkey" FOREIGN KEY ("goal_id") REFERENCES "goals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment_operations" ADD CONSTRAINT "investment_operations_investment_id_fkey" FOREIGN KEY ("investment_id") REFERENCES "investments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment_operations" ADD CONSTRAINT "investment_operations_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment_incomes" ADD CONSTRAINT "investment_incomes_investment_id_fkey" FOREIGN KEY ("investment_id") REFERENCES "investments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment_incomes" ADD CONSTRAINT "investment_incomes_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;