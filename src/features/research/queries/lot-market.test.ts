import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/public-env", () => ({
  publicEnv: {
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-key",
  },
}));
vi.mock("@/server/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/server/db", () => ({ db: {} }));

import { cents } from "@/domain/money";
import { DEFAULT_EVALUATE_FILTERS, type EvaluateFilters } from "@/domain/research/evaluate";

import { buildMarketVariants, toLotMarketVariant } from "./lot-market";

const LOT_ID = "0195a000-0000-7000-8000-000000000001";

function makeVariantEval(level: "model" | "family" | "version", count: number) {
  const sales = Array.from({ length: count }, (_, idx) => ({
    sale: {
      id: `sale-${idx}`,
      endsAt: new Date("2026-11-01T12:00:00Z"),
      url: "https://example.com",
      title: "CHEVROLET ONIX",
      state: "SP" as const,
      city: "São Paulo",
      brand: "CHEVROLET",
      model: "ONIX",
      modelYear: 2022,
      mileageKm: 40000,
      category: "Carros",
      damageLevel: null,
      fipeCode: "004519-5",
      origin: "financiamento" as const,
      finalBid: cents(3_500_000 + idx * 100_000),
      marketValue: cents(6_000_000),
      source: "Freitas",
      photoUrl: null,
    },
    excluded: false,
    similarity: null,
  }));
  return {
    level,
    comparables: sales,
    answer:
      count >= 5
        ? {
            kind: "band" as const,
            n: count,
            low: cents(3_500_000),
            median: cents(3_800_000),
            high: cents(4_100_000),
            confidence: "medium" as const,
            marketRatio: 0.63,
            from: new Date("2026-01-01T00:00:00Z"),
            to: new Date("2026-11-01T00:00:00Z"),
          }
        : { kind: "few" as const, n: count, needed: 5 },
  };
}

describe("toLotMarketVariant & buildMarketVariants", () => {
  const baseFilters: EvaluateFilters = {
    ...DEFAULT_EVALUATE_FILTERS,
    vehicle: { brand: "CHEVROLET", model: "ONIX" },
    yearFrom: 2021,
    yearTo: 2023,
    lot: LOT_ID,
  };

  it("preserva marca, modelo, familia e versao no href de cada variante", () => {
    const familyVariant = toLotMarketVariant(
      { ...baseFilters, family: "CHEVROLET|ONIX|PLUS" },
      makeVariantEval("family", 8),
      {},
    );
    const versionVariant = toLotMarketVariant({ ...baseFilters, version: "004519-5" }, makeVariantEval("version", 6), {
      "004519-5": "Onix LT 1.0",
    });

    expect(familyVariant.href).toContain("marca=CHEVROLET");
    expect(familyVariant.href).toContain("modelo=ONIX");
    expect(familyVariant.href).toContain("familia=CHEVROLET%7CONIX%7CPLUS");
    expect(versionVariant.href).toContain("versao=004519-5");
  });

  it("omite variantes sem faixa ou com a mesma contagem da variante mais ampla", () => {
    const base = toLotMarketVariant(baseFilters, makeVariantEval("model", 10), {});
    const sameCountFamily = toLotMarketVariant(
      { ...baseFilters, family: "CHEVROLET|ONIX|PLUS" },
      makeVariantEval("family", 10),
      {},
    );
    const narrowerVersion = toLotMarketVariant({ ...baseFilters, version: "004519-5" }, makeVariantEval("version", 6), {
      "004519-5": "Onix LT 1.0",
    });
    const tooSmallVersion = toLotMarketVariant(
      { ...baseFilters, version: "004519-9" },
      makeVariantEval("version", 3),
      {},
    );

    const result = buildMarketVariants(base, [sameCountFamily, narrowerVersion, tooSmallVersion]);
    expect(result.map((v) => v.level)).toEqual(["model", "version"]);
  });
});
