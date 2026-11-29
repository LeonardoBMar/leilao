-- DropIndex
DROP INDEX "listing_observations_positive_bid_idx";

-- DropIndex
DROP INDEX "listings_search_text_trgm_idx";

-- AlterTable
ALTER TABLE "user_preferences" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "user_profiles" ALTER COLUMN "updated_at" DROP DEFAULT;

-- CreateIndex
CREATE INDEX "listings_relist_lookup_idx" ON "listings"("source_id", "vehicle_key", "model_year", "mileage_km") WHERE ("vehicle_key" IS NOT NULL AND "mileage_km" IS NOT NULL);
