-- CreateEnum
CREATE TYPE "PortfolioClass" AS ENUM ('FIXED_INCOME', 'STOCKS', 'REIT', 'INTERNATIONAL', 'CRYPTO');

-- AlterTable
ALTER TABLE "investments" ADD COLUMN "portfolio_class" "PortfolioClass";

-- CreateTable
CREATE TABLE "portfolio_targets" (
    "user_id" TEXT NOT NULL,
    "class" "PortfolioClass" NOT NULL,
    "percent" DECIMAL(5,2) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "portfolio_targets_pkey" PRIMARY KEY ("user_id","class")
);

-- AddForeignKey
ALTER TABLE "portfolio_targets" ADD CONSTRAINT "portfolio_targets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;