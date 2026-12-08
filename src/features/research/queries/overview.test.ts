import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireUserMock, catalogSourcesMock, queryRawMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  catalogSourcesMock: vi.fn(),
  queryRawMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock("@/server/auth", () => ({
  requireUser: () => requireUserMock(),
}));

vi.mock("@/server/catalog-values", () => ({
  catalogSources: () => catalogSourcesMock(),
}));

vi.mock("@/server/db", () => ({
  db: {
    $queryRaw: (...args: unknown[]) => queryRawMock(...args),
  },
}));

import { DEFAULT_RESEARCH_FILTERS, type ResearchFilters } from "@/domain/research/filters";

import { getResearchFacets, getResearchOverview } from "./overview";
import { salesWhere } from "./sql";

function makeFilters(overrides: Partial<ResearchFilters> = {}): ResearchFilters {
  return {
    ...DEFAULT_RESEARCH_FILTERS,
    ...overrides,
  };
}

describe("research/queries/sql salesWhere", () => {
  it("inclui condição nula para sem-monta e textual para condição classificada", () => {
    const base = salesWhere(makeFilters({ condition: "sem-monta" }), {});
    expect(base.sql).toContain("l.damage_level IS NULL");
    expect(base.sql).toContain("l.category =");
    expect(base.values).toContain("Carros");

    const classified = salesWhere(makeFilters({ condition: "pequena" }), {});
    expect(classified.sql).toContain("l.damage_level::text =");
    expect(classified.values).toContain("small");
  });

  it("respeita escopos parciais e aplica filtros opcionais de estado, fonte, km, período, veículo e razão", () => {
    const unscoped = salesWhere(makeFilters({ state: "SP", source: "leilo", maxKm: 50_000 }), {
      category: false,
      condition: false,
      state: false,
      source: false,
      mileage: false,
    });
    expect(unscoped.sql).not.toContain("l.category =");
    expect(unscoped.sql).not.toContain("l.damage_level");
    expect(unscoped.sql).not.toContain("l.state =");
    expect(unscoped.sql).not.toContain("l.source_id =");
    expect(unscoped.sql).not.toContain("l.mileage_km <=");

    const full = salesWhere(
      makeFilters({
        state: "SP",
        source: "leilo",
        maxKm: 50_000,
        period: 30,
        vehicle: { brand: "FIAT", model: "UNO" },
        yearFrom: 2015,
        yearTo: 2020,
      }),
      { ratio: true },
    );
    expect(full.sql).toContain("l.state =");
    expect(full.sql).toContain("l.source_id =");
    expect(full.sql).toContain("l.mileage_km <=");
    expect(full.sql).toContain("l.vehicle_key =");
    expect(full.sql).toContain("l.model_year >=");
    expect(full.sql).toContain("l.model_year <=");
    expect(full.sql).toContain("l.market_value_cents > 0");
    expect(full.sql).toContain("BETWEEN");
    expect(full.values).toEqual(expect.arrayContaining(["SP", "leilo", 50_000, "FIAT|UNO", 2015, 2020]));
  });
});

describe("research/queries/overview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUserMock.mockResolvedValue({ id: "user-1" });
    catalogSourcesMock.mockResolvedValue([
      { id: "freitas", name: "Freitas" },
      { id: "leilo", name: "Leilo" },
      { id: "superbid", name: "Superbid" },
      { id: "unused", name: "Sem Vendas" },
    ]);
  });

  it("getResearchOverview retorna fallback zerado quando consulta volta vazia", async () => {
    queryRawMock.mockResolvedValue([]);
    await expect(getResearchOverview()).resolves.toEqual({ sales: 0, fipeMatched: 0, since: null });
  });

  it("getResearchFacets agrega dimensões, ordena fontes e ignora UFs/modelos malformados", async () => {
    const sinceDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000);
    queryRawMock.mockImplementation(async (query: { sql?: string }) => {
      const sqlText = query.sql ?? "";
      if (sqlText.includes("fipeMatched")) {
        return [{ sales: 30, fipeMatched: 20, since: sinceDate }];
      }
      if (sqlText.includes("within_km")) {
        return [
          {
            level: "unclassified",
            category: "Carros",
            state: "SP",
            source_id: "leilo",
            within_km: true,
            n: 5,
            known: 4,
          },
          {
            level: "unclassified",
            category: "Carros",
            state: "SP",
            source_id: "freitas",
            within_km: true,
            n: 5,
            known: 3,
          },
          {
            level: "unclassified",
            category: "Carros",
            state: "SP",
            source_id: "superbid",
            within_km: false,
            n: 8,
            known: 2,
          },
          { level: "small", category: "Carros", state: "MG", source_id: "leilo", within_km: true, n: 4, known: 4 },
          {
            level: "unclassified",
            category: "Motos",
            state: "XX",
            source_id: "leilo",
            within_km: true,
            n: 2,
            known: 1,
          },
          { level: "unclassified", category: null, state: null, source_id: "leilo", within_km: true, n: 1, known: 0 },
        ];
      }
      if (sqlText.includes("l.model_year::int AS year")) {
        return [
          { year: 2022, n: 7 },
          { year: 2021, n: 3 },
        ];
      }
      if (sqlText.includes("t.key")) {
        return [
          { key: "FIAT|UNO", n: 12 },
          { key: "INVALID", n: 3 },
        ];
      }
      return [];
    });

    const facets = await getResearchFacets(
      makeFilters({
        category: "carros",
        condition: "sem-monta",
        maxKm: 50_000,
        vehicle: { brand: "FIAT", model: "UNO" },
      }),
    );

    expect(facets.conditions["sem-monta"]).toBe(10);
    expect(facets.conditions.pequena).toBe(4);
    expect(facets.categories).toEqual({ carros: 10, motos: 2, utilitarios: 0, sucatas: 0 });
    expect(facets.states).toEqual({ SP: 10 });
    expect(facets.sources).toEqual([
      { id: "freitas", name: "Freitas", sales: 5 },
      { id: "leilo", name: "Leilo", sales: 5 },
    ]);
    expect(facets.mileage).toEqual({ total: 18, known: 9 });
    expect(facets.years).toEqual([
      { year: 2022, sales: 7 },
      { year: 2021, sales: 3 },
    ]);
    expect(facets.models).toEqual([{ brand: "FIAT", model: "UNO", label: "Fiat Uno", sales: 12 }]);
    expect(facets.periods.length).toBeGreaterThan(0);
  });
});
