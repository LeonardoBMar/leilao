-- Restaura índices manuais e defaults de updated_at removidos pelo drift do Prisma em 20261129162559_add_listings_relist_lookup_idx.

-- Curva de lances e passos de uma venda (`getBidCurve`, `getSaleBids`): apenas observações com lance positivo (D-84).
CREATE INDEX IF NOT EXISTS "listing_observations_positive_bid_idx"
  ON "listing_observations"("listing_id", "observed_at" DESC)
  WHERE ("bid_cents" > 0);

-- Busca por substring/trigramas no catálogo (D-91).
CREATE INDEX IF NOT EXISTS "listings_search_text_trgm_idx"
  ON "listings" USING GIN ("search_text" gin_trgm_ops);

-- Restaura defaults de updated_at.
ALTER TABLE "user_preferences" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "user_profiles" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
