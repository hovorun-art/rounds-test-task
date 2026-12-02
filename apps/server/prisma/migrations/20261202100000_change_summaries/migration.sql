-- CreateEnum
CREATE TYPE "SummarySource" AS ENUM ('RULE', 'LLM');

-- CreateEnum
CREATE TYPE "SummaryStatus" AS ENUM ('PENDING', 'DONE', 'UNUSABLE', 'UNAVAILABLE', 'CAP_REACHED');

-- CreateTable
CREATE TABLE "change_summaries" (
    "id" SERIAL NOT NULL,
    "snapshot_id" BIGINT NOT NULL,
    "source" "SummarySource",
    "status" "SummaryStatus" NOT NULL,
    "text" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "change_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "llm_usage" (
    "day" DATE NOT NULL,
    "calls" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "llm_usage_pkey" PRIMARY KEY ("day")
);

-- CreateIndex
CREATE UNIQUE INDEX "change_summaries_snapshot_id_key" ON "change_summaries"("snapshot_id");

-- AddForeignKey
ALTER TABLE "change_summaries" ADD CONSTRAINT "change_summaries_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "snapshots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-added: each changed snapshot stored before summaries gets a pending row the summarizer classifies.
INSERT INTO "change_summaries" ("snapshot_id", "status", "attempts", "next_attempt_at", "created_at", "updated_at")
SELECT "id", 'PENDING', 0, now(), now(), now()
FROM "snapshots"
WHERE "changed" = true AND "deleted_at" IS NULL;
