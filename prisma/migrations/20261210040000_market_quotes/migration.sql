-- CreateEnum
CREATE TYPE "QuoteSource" AS ENUM ('B3', 'CRYPTO');

-- CreateTable
CREATE TABLE "market_quotes" (
    "source" "QuoteSource" NOT NULL,
    "symbol" TEXT NOT NULL,
    "name" TEXT,
    "price" DECIMAL(18,8) NOT NULL,
    "quoted_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "market_quotes_pkey" PRIMARY KEY ("source","symbol")
);