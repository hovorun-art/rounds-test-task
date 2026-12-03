-- What the database holds that schema.prisma cannot express. It is not run: each object is made by a migration
-- finished by hand (`prisma migrate dev --create-only`, then edited), and Prisma does not know of it, so a migration
-- it generates later may try to drop or rebuild it: read every generated migration before applying it.
--
-- Written as Postgres prints each object back. src/infra/database/beyond-schema.int.test.ts migrates a fresh
-- database and checks it against this file both ways: every object here is held as written, and every index the
-- database holds is made by schema.prisma or written here.

-- One partition per UTC day (snapshots_YYYY_MM_DD), made ahead and dropped after the retention by
-- PostgresSnapshotPartitions. Migration 20261202120000_snapshot_partitions.
CREATE TABLE snapshots (...) PARTITION BY RANGE (created_at);

-- The summarizer's queue: only the waiting rows, a few among the done ones of 90 days, in the order it takes them.
-- Migration 20261203100000_partial_indexes.
CREATE INDEX change_summaries_pending_idx ON public.change_summaries USING btree (snapshot_id) WHERE (status = 'PENDING'::"SummaryStatus");

-- The sweep of polls a stopped server left POLLING: only those rows, not every poll of 90 days.
-- Migration 20261203100000_partial_indexes.
CREATE INDEX snapshots_polling_idx ON ONLY public.snapshots USING btree (created_at) WHERE (status = 'POLLING'::"PollStatus");
