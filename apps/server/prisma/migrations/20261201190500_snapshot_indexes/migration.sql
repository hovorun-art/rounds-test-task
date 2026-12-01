-- CreateIndex
CREATE INDEX "snapshots_competitor_id_created_at_idx" ON "snapshots"("competitor_id", "created_at");

-- CreateIndex
CREATE INDEX "snapshots_competitor_id_fetched_at_idx" ON "snapshots"("competitor_id", "fetched_at");

-- CreateIndex
CREATE INDEX "snapshots_competitor_id_id_idx" ON "snapshots"("competitor_id", "id");

-- CreateIndex
CREATE INDEX "snapshots_status_idx" ON "snapshots"("status");

