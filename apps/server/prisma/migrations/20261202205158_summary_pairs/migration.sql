/*
  Warnings:

  - Made the column `source` on table `change_summaries` required. This step will fail if there are existing NULL values in that column.

*/
-- CreateEnum
CREATE TYPE "ChangeKind" AS ENUM ('PRICE_CHANGED', 'DELISTED', 'BACK', 'NOW_LISTED', 'TAGLINE_REMOVED', 'DESCRIPTION_REMOVED');

-- AlterTable
ALTER TABLE "change_summaries" ADD COLUMN     "after_state_id" INTEGER,
ADD COLUMN     "before_state_id" INTEGER,
ADD COLUMN     "kinds" "ChangeKind"[] DEFAULT ARRAY[]::"ChangeKind"[],
ALTER COLUMN "source" SET NOT NULL;

-- AlterTable
ALTER TABLE "listing_states" ADD COLUMN     "used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "change_summaries_before_state_id_after_state_id_idx" ON "change_summaries"("before_state_id", "after_state_id");

-- CreateIndex
CREATE INDEX "change_summaries_after_state_id_idx" ON "change_summaries"("after_state_id");

-- CreateIndex
CREATE INDEX "listing_states_used_at_idx" ON "listing_states"("used_at");

-- AddForeignKey
ALTER TABLE "change_summaries" ADD CONSTRAINT "change_summaries_before_state_id_fkey" FOREIGN KEY ("before_state_id") REFERENCES "listing_states"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_summaries" ADD CONSTRAINT "change_summaries_after_state_id_fkey" FOREIGN KEY ("after_state_id") REFERENCES "listing_states"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
