-- CreateEnum
CREATE TYPE "EconomicSeries" AS ENUM ('CDI', 'IPCA');

-- CreateTable
CREATE TABLE "economic_indexes" (
    "series" "EconomicSeries" NOT NULL,
    "date" DATE NOT NULL,
    "value" DECIMAL(12,8) NOT NULL,

    CONSTRAINT "economic_indexes_pkey" PRIMARY KEY ("series","date")
);