-- DropIndex
DROP INDEX "snapshots_status_idx";

-- CreateIndex
CREATE INDEX "change_summaries_snapshot_created_at_idx" ON "change_summaries"("snapshot_created_at");


-- Hand-added (made with --create-only): Prisma cannot express a partial index. See prisma/beyond-schema.sql.
CREATE INDEX "change_summaries_pending_idx" ON "change_summaries"("snapshot_id") WHERE "status" = 'PENDING';

CREATE INDEX "snapshots_polling_idx" ON "snapshots"("created_at") WHERE "status" = 'POLLING';
