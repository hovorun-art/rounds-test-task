-- CreateIndex
CREATE INDEX "change_summaries_status_next_attempt_at_idx" ON "change_summaries"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "change_summaries_snapshot_created_at_idx" ON "change_summaries"("snapshot_created_at");

