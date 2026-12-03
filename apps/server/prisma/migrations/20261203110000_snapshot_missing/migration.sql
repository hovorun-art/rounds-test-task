-- CreateEnum
CREATE TYPE "ListingField" AS ENUM ('TITLE', 'TAGLINE', 'DESCRIPTION', 'PRICE');

-- AlterTable
ALTER TABLE "snapshots" ADD COLUMN     "missing" "ListingField"[] DEFAULT ARRAY[]::"ListingField"[];
