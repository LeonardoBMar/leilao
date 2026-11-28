import { describe, expect, it } from "vitest";

import { type ClosedListingSample, summarizeEscalation24h, summarizeLiquidity } from "./liquidity";

describe("summarizeLiquidity", () => {
  it("retorna null abaixo do mínimo de 5 lotes decididos", () => {
    const samples: ClosedListingSample[] = [
      { status: "sold", bidCount: 10 },
      { status: "sold", bidCount: 12 },
      { status: "unsold", bidCount: null },
      { status: "conditional", bidCount: 3 },
    ];
    expect(summarizeLiquidity(samples, "model")).toBeNull();
  });

  it("calcula taxa de venda, condicional, sem venda e mediana de lances", () => {
    const samples: ClosedListingSample[] = [
      { status: "sold", bidCount: 4 },
      { status: "sold", bidCount: 8 },
      { status: "sold", bidCount: 12 },
      { status: "sold", bidCount: 20 },
      { status: "sold", bidCount: 30 },
      { status: "conditional", bidCount: 2 },
      { status: "unsold", bidCount: 0 },
      { status: "unsold", bidCount: null },
    ];
    const result = summarizeLiquidity(samples, "model");
    expect(result).not.toBeNull();
    expect(result?.soldCount).toBe(5);
    expect(result?.decidedCount).toBe(8);
    expect(result?.sellThroughRate).toBeCloseTo(5 / 8, 5);
    expect(result?.conditionalRate).toBeCloseTo(1 / 8, 5);
    expect(result?.unsoldRate).toBeCloseTo(2 / 8, 5);
    expect(result?.medianBidCount).toBe(12);
    expect(result?.scope).toBe("model");
  });

  it("omite mediana de lances quando há menos de 5 vendas com contagem positiva", () => {
    const samples: ClosedListingSample[] = [
      { status: "sold", bidCount: 10 },
      { status: "sold", bidCount: null },
      { status: "sold", bidCount: 0 },
      { status: "unsold", bidCount: null },
      { status: "unsold", bidCount: null },
    ];
    const result = summarizeLiquidity(samples, "category");
    expect(result?.sellThroughRate).toBeCloseTo(0.6, 5);
    expect(result?.medianBidCount).toBeNull();
    expect(result?.scope).toBe("category");
  });
});

describe("summarizeEscalation24h", () => {
  it("retorna null abaixo do mínimo ou após descartar valores fora de (0, 1]", () => {
    expect(summarizeEscalation24h([0.5, 0.6, 0.7, 0.8], "model")).toBeNull();
    expect(summarizeEscalation24h([0, -0.2, 1.4, Number.NaN, 0.5, 0.6, 0.7, 0.8], "model")).toBeNull();
  });

  it("calcula fração mediana em 24h e salto nas últimas 24h", () => {
    const result = summarizeEscalation24h([0.5, 0.6, 0.65, 0.7, 0.8], "model");
    expect(result).not.toBeNull();
    expect(result?.medianShareAt24h).toBeCloseTo(0.65, 5);
    expect(result?.last24hShare).toBeCloseTo(0.35, 5);
    expect(result?.n).toBe(5);
    expect(result?.scope).toBe("model");
  });
});
