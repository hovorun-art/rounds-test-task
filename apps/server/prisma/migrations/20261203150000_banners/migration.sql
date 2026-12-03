-- CreateTable
CREATE TABLE "banners" (
    "id" SERIAL NOT NULL,
    "competitor_id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "last_seen_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "banners_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "banners_last_seen_at_idx" ON "banners"("last_seen_at");

-- CreateIndex
CREATE UNIQUE INDEX "banners_competitor_id_text_key" ON "banners"("competitor_id", "text");

-- AddForeignKey
ALTER TABLE "banners" ADD CONSTRAINT "banners_competitor_id_fkey" FOREIGN KEY ("competitor_id") REFERENCES "competitors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

