-- Hand-finished (made with --create-only): Prisma cannot express partitions. One transaction:
-- snapshots is rebuilt PARTITION BY RANGE (created_at), one partition per UTC day, copying every row with its id.

-- The summaries leave the old table first, and the sequence of ids is kept for the new one.
ALTER TABLE "change_summaries" DROP CONSTRAINT "change_summaries_snapshot_id_fkey";
DROP INDEX "change_summaries_snapshot_id_key";
ALTER SEQUENCE "snapshots_id_seq" OWNED BY NONE;
ALTER TABLE "snapshots" RENAME TO "snapshots_old";

-- CreateTable
CREATE TABLE "snapshots" (
    "id" BIGINT NOT NULL DEFAULT nextval('snapshots_id_seq'),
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

    CONSTRAINT "snapshots_new_pkey" PRIMARY KEY ("id", "created_at")
) PARTITION BY RANGE ("created_at");
ALTER SEQUENCE "snapshots_id_seq" OWNED BY "snapshots"."id";

-- A partition for every day that has polls and for today and the next 7 days.
DO $$
DECLARE
    partition_day DATE;
BEGIN
    FOR partition_day IN
        SELECT "day" FROM (
            SELECT DISTINCT "created_at"::date AS "day" FROM "snapshots_old"
            UNION
            SELECT (now() AT TIME ZONE 'UTC')::date + "ahead" FROM generate_series(0, 7) AS "ahead"
        ) AS days
        ORDER BY "day"
    LOOP
        EXECUTE format(
            'CREATE TABLE %I PARTITION OF "snapshots" FOR VALUES FROM (%L) TO (%L)',
            'snapshots_' || to_char(partition_day, 'YYYY_MM_DD'), partition_day, partition_day + 1
        );
    END LOOP;
END $$;

-- Every row is copied with its id.
INSERT INTO "snapshots" ("id", "competitor_id", "status", "fetched_at", "outcome", "failure", "state_id", "changed", "created_at", "updated_at", "deleted_at")
SELECT "id", "competitor_id", "status", "fetched_at", "outcome", "failure", "state_id", "changed", "created_at", "updated_at", "deleted_at"
FROM "snapshots_old";

-- The summaries keep a copy of their poll's start.
ALTER TABLE "change_summaries" ADD COLUMN "snapshot_created_at" TIMESTAMP(3);
UPDATE "change_summaries" SET "snapshot_created_at" = "snapshots_old"."created_at"
FROM "snapshots_old" WHERE "snapshots_old"."id" = "change_summaries"."snapshot_id";
ALTER TABLE "change_summaries" ALTER COLUMN "snapshot_created_at" SET NOT NULL;

DROP TABLE "snapshots_old";
ALTER INDEX "snapshots_new_pkey" RENAME TO "snapshots_pkey";

-- CreateIndex
CREATE INDEX "snapshots_competitor_id_created_at_idx" ON "snapshots"("competitor_id", "created_at");

-- CreateIndex
CREATE INDEX "snapshots_competitor_id_fetched_at_idx" ON "snapshots"("competitor_id", "fetched_at");

-- CreateIndex
CREATE INDEX "snapshots_competitor_id_id_idx" ON "snapshots"("competitor_id", "id");

-- CreateIndex
CREATE INDEX "snapshots_status_idx" ON "snapshots"("status");

-- CreateIndex
CREATE INDEX "snapshots_state_id_idx" ON "snapshots"("state_id");

-- CreateIndex
CREATE UNIQUE INDEX "change_summaries_snapshot_id_snapshot_created_at_key" ON "change_summaries"("snapshot_id", "snapshot_created_at");

-- AddForeignKey
ALTER TABLE "snapshots" ADD CONSTRAINT "snapshots_competitor_id_fkey" FOREIGN KEY ("competitor_id") REFERENCES "competitors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "snapshots" ADD CONSTRAINT "snapshots_state_id_fkey" FOREIGN KEY ("state_id") REFERENCES "listing_states"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_summaries" ADD CONSTRAINT "change_summaries_snapshot_id_snapshot_created_at_fkey" FOREIGN KEY ("snapshot_id", "snapshot_created_at") REFERENCES "snapshots"("id", "created_at") ON DELETE RESTRICT ON UPDATE CASCADE;
