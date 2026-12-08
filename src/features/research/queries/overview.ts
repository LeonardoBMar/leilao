import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { cache } from "react";
import { z } from "zod";

import { CATEGORY_OF_KEY } from "@/domain/listings/criteria";
import {
  availablePeriods,
  DAMAGE_OF_CONDITION,
  type ResearchCategory,
  type ResearchCondition,
  type ResearchFilters,
  vehicleLabel,
} from "@/domain/research/filters";
import { isStateCode, type StateCode } from "@/domain/research/states";
import { type ExcludedSales, type GroupSummary, RATIO_BOUNDS, summarize } from "@/domain/research/summary";
import { requireUser } from "@/server/auth";
import { catalogSources } from "@/server/catalog-values";

import type { ResearchFacets, ResearchOverview } from "../types";
import {
  cacheKeyFilters,
  levelSchema,
  MODEL_SUGGESTIONS_LIMIT,
  RATIO,
  RESEARCH_CACHE_TAG,
  rows,
  salesSince,
  salesWhere,
  sql,
  statsColumns,
  statsShape,
  toStats,
  VEHICLE_KEY,
} from "./sql";

/** Uma vez por requisição (cabeçalho e blocos usam a mesma base); entre requisições, o cache do catálogo (D-78). */
export const getResearchOverview = cache(async (): Promise<ResearchOverview> => {
  await requireUser();
  return loadResearchOverview();
});

async function loadResearchOverview(): Promise<ResearchOverview> {
  "use cache";
  cacheLife("catalog");
  cacheTag(RESEARCH_CACHE_TAG);
  const [row] = await rows(
    z.object({ sales: z.number().int(), fipeMatched: z.number().int(), since: z.date().nullable() }),
    sql`SELECT count(*)::int AS sales,
        count(*) FILTER (WHERE l.market_value_origin IN ('fipe_version', 'fipe_family'))::int AS "fipeMatched",
        min(l.ends_at) AS since
      FROM listings l JOIN sources s ON s.id = l.source_id
      WHERE l.status = 'sold' AND l.final_bid_cents > 0 AND s.supports_final_price = true AND l.ends_at >= ${salesSince()}`,
  );
  return row ?? { sales: 0, fipeMatched: 0, since: null };
}

/**
 * Contagens da barra de filtros: vendas por condição e por categoria (cada uma com os outros filtros) e os modelos com
 * venda na categoria e condição do filtro, para a busca.
 */
export async function getResearchFacets(filters: ResearchFilters): Promise<ResearchFacets> {
  await requireUser();
  return loadResearchFacets(cacheKeyFilters(filters));
}

type FacetRow = {
  level: string;
  category: string | null;
  state: string | null;
  source_id: string;
  within_km: boolean;
  n: number;
  known: number;
};

async function loadResearchFacets(filters: ResearchFilters): Promise<ResearchFacets> {
  "use cache";
  cacheLife("catalog");
  cacheTag(RESEARCH_CACHE_TAG);
  const level = sql`coalesce(l.damage_level::text, 'unclassified')`;
  const withinKm = filters.maxKm === null ? sql`true` : sql`coalesce(l.mileage_km <= ${filters.maxKm}, false)`;
  const [{ since }, facetRows, sourceRows, byYear, models] = await Promise.all([
    loadResearchOverview(),
    rows(
      z.object({
        level: levelSchema,
        category: z.string().nullable(),
        state: z.string().nullable(),
        source_id: z.string(),
        within_km: z.boolean(),
        n: z.number().int(),
        known: z.number().int(),
      }),
      sql`SELECT ${level} AS level, l.category::text AS category, l.state::text AS state, l.source_id,
          ${withinKm} AS within_km, count(*)::int AS n, count(l.mileage_km)::int AS known
        FROM listings l
        WHERE ${salesWhere(filters, { condition: false, category: false, state: false, source: false, mileage: false })}
        GROUP BY 1, 2, 3, 4, 5`,
    ),
    catalogSources(),
    // Anos do modelo escolhido, sem o próprio filtro de ano (senão a lista encolheria para a faixa).
    filters.vehicle === null
      ? Promise.resolve([])
      : rows(
          z.object({ year: z.number().int(), n: z.number().int() }),
          sql`SELECT l.model_year::int AS year, count(*)::int AS n FROM listings l
            WHERE ${salesWhere({ ...filters, yearFrom: null, yearTo: null }, {})} AND l.model_year IS NOT NULL
            GROUP BY 1 ORDER BY 1 DESC`,
        ),
    rows(
      z.object({ key: z.string(), n: z.number().int() }),
      sql`SELECT t.key, count(*)::int AS n
        FROM (SELECT ${VEHICLE_KEY} AS key FROM listings l
          WHERE ${salesWhere({ ...filters, vehicle: null, state: null }, {})}) t
        WHERE t.key IS NOT NULL GROUP BY t.key ORDER BY 2 DESC, 1 LIMIT ${MODEL_SUGGESTIONS_LIMIT}`,
    ),
  ]);

  const counts = aggregateFacetRows(facetRows, filters);
  const byCondition = (condition: ResearchCondition) =>
    counts.levelCounts.get(DAMAGE_OF_CONDITION[condition] ?? "unclassified") ?? 0;
  const ofCategory = (category: ResearchCategory) => counts.categoryCounts.get(CATEGORY_OF_KEY[category]) ?? 0;

  return {
    conditions: {
      "sem-monta": byCondition("sem-monta"),
      pequena: byCondition("pequena"),
      media: byCondition("media"),
      grande: byCondition("grande"),
      sucata: byCondition("sucata"),
    },
    categories: {
      carros: ofCategory("carros"),
      motos: ofCategory("motos"),
      utilitarios: ofCategory("utilitarios"),
      sucatas: ofCategory("sucatas"),
    },
    states: counts.stateCounts,
    sources: formatFacetSources(sourceRows, counts.sourceCounts),
    mileage: counts.mileage,
    years: byYear.map(({ year, n }) => ({ year, sales: n })),
    models: formatModelOptions(models),
    periods: availablePeriods(since, new Date()),
  };
}

const incrementCount = (counts: Map<string, number>, key: string, delta: number) => {
  counts.set(key, (counts.get(key) ?? 0) + delta);
};

function rowMatchFlags(row: FacetRow, filters: ResearchFilters, targetCategory: string, targetLevel: string) {
  return {
    category: row.category === targetCategory,
    condition: row.level === targetLevel,
    state: filters.state === null || row.state === filters.state,
    source: filters.source === null || row.source_id === filters.source,
    km: filters.maxKm === null || row.within_km,
  };
}

function aggregateFacetRows(facetRows: readonly FacetRow[], filters: ResearchFilters) {
  const targetCategory = CATEGORY_OF_KEY[filters.category];
  const targetLevel = DAMAGE_OF_CONDITION[filters.condition] ?? "unclassified";
  const levelCounts = new Map<string, number>();
  const categoryCounts = new Map<string, number>();
  const stateCounts: Partial<Record<StateCode, number>> = {};
  const sourceCounts = new Map<string, number>();
  let total = 0;
  let known = 0;

  for (const row of facetRows) {
    const flags = rowMatchFlags(row, filters, targetCategory, targetLevel);
    const misses =
      Number(!flags.category) +
      Number(!flags.condition) +
      Number(!flags.state) +
      Number(!flags.source) +
      Number(!flags.km);
    if (misses > 1) continue;

    const allOtherMatch = (matched: boolean) => misses === 0 || !matched;
    if (allOtherMatch(flags.condition)) incrementCount(levelCounts, row.level, row.n);
    if (allOtherMatch(flags.category) && row.category !== null) incrementCount(categoryCounts, row.category, row.n);
    if (allOtherMatch(flags.state) && row.state !== null && isStateCode(row.state)) {
      stateCounts[row.state] = (stateCounts[row.state] ?? 0) + row.n;
    }
    if (allOtherMatch(flags.source)) incrementCount(sourceCounts, row.source_id, row.n);
    if (allOtherMatch(flags.km)) {
      total += row.n;
      known += row.known;
    }
  }

  return { levelCounts, categoryCounts, stateCounts, sourceCounts, mileage: { total, known } };
}

function formatFacetSources(
  sourceRows: readonly { id: string; name: string }[],
  sourceCounts: ReadonlyMap<string, number>,
): ResearchFacets["sources"] {
  return sourceRows
    .flatMap(({ id, name }) => {
      const sales = sourceCounts.get(id) ?? 0;
      return sales > 0 ? [{ id, name, sales }] : [];
    })
    .toSorted((a, b) => b.sales - a.sales || a.name.localeCompare(b.name));
}

function formatModelOptions(models: readonly { key: string; n: number }[]): ResearchFacets["models"] {
  return models.flatMap(({ key, n }) => {
    const [brand = "", model = ""] = key.split("|");
    return brand && model ? [{ brand, model, label: vehicleLabel({ brand, model }), sales: n }] : [];
  });
}

/** Vendas do filtro que ficam fora dos gráficos em %, por motivo. */
export const getExcludedSales = cache(async (filters: ResearchFilters): Promise<ExcludedSales> => {
  await requireUser();
  return loadExcludedSales(cacheKeyFilters(filters));
});

async function loadExcludedSales(filters: ResearchFilters): Promise<ExcludedSales> {
  "use cache";
  cacheLife("catalog");
  cacheTag(RESEARCH_CACHE_TAG);
  const [row] = await rows(
    z.object({ noMarketValue: z.number().int(), outOfBounds: z.number().int() }),
    sql`SELECT count(*) FILTER (WHERE coalesce(l.market_value_cents, 0) <= 0)::int AS "noMarketValue",
        count(*) FILTER (WHERE l.market_value_cents > 0
          AND ${RATIO} NOT BETWEEN ${RATIO_BOUNDS.min}::float8 AND ${RATIO_BOUNDS.max}::float8)::int AS "outOfBounds"
      FROM listings l WHERE ${salesWhere(filters, {})}`,
  );
  return row ?? { noMarketValue: 0, outOfBounds: 0 };
}

/** Lance final (centavos) de todas as vendas do filtro, para a leitura de um modelo em R$. */
export const getPriceSummary = cache(async (filters: ResearchFilters): Promise<GroupSummary> => {
  await requireUser();
  return loadPriceSummary(cacheKeyFilters(filters));
});

async function loadPriceSummary(filters: ResearchFilters): Promise<GroupSummary> {
  "use cache";
  cacheLife("catalog");
  cacheTag(RESEARCH_CACHE_TAG);
  const [row] = await rows(
    z.object(statsShape),
    sql`SELECT ${statsColumns(sql`l.final_bid_cents::float8`)} FROM listings l
      WHERE ${salesWhere(filters, {})} HAVING count(*) > 0`,
  );
  return summarize(row && toStats(row));
}
