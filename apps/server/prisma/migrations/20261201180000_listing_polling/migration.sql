-- CreateEnum
CREATE TYPE "PollStatus" AS ENUM ('POLLING', 'POLLED');

-- CreateEnum
CREATE TYPE "PollOutcome" AS ENUM ('LISTED', 'NOT_LISTED', 'FAILED');

-- CreateEnum
CREATE TYPE "FailureReason" AS ENUM ('TIMEOUT', 'UNREACHABLE', 'ERROR_STATUS', 'UNREADABLE', 'RATE_LIMITED', 'INTERRUPTED');

-- CreateEnum
CREATE TYPE "PricePeriod" AS ENUM ('MONTH', 'YEAR');

-- CreateTable
CREATE TABLE "listing_states" (
    "id" SERIAL NOT NULL,
    "competitor_id" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "title" TEXT,
    "tagline" TEXT,
    "description" TEXT,
    "price_text" TEXT,
    "price_amount" DECIMAL(12,2),
    "price_currency" TEXT,
    "price_period" "PricePeriod",
    "raw" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "listing_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "snapshots" (
    "id" BIGSERIAL NOT NULL,
    "competitor_id" TEXT NOT NULL,
    "status" "PollStatus" NOT NULL,
    "fetched_at" TIMESTAMP(3),
    "outcome" "PollOutcome",
    "failure" "FailureReason",
    "state_id" INTEGER,
    "changed" BOOLEAN,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "listing_states_competitor_id_hash_key" ON "listing_states"("competitor_id", "hash");

-- AddForeignKey
ALTER TABLE "listing_states" ADD CONSTRAINT "listing_states_competitor_id_fkey" FOREIGN KEY ("competitor_id") REFERENCES "competitors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "snapshots" ADD CONSTRAINT "snapshots_competitor_id_fkey" FOREIGN KEY ("competitor_id") REFERENCES "competitors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "snapshots" ADD CONSTRAINT "snapshots_state_id_fkey" FOREIGN KEY ("state_id") REFERENCES "listing_states"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

