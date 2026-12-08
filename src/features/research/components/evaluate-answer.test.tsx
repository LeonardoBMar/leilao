import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { cents } from "@/domain/money";
import { DEFAULT_EVALUATE_FILTERS, type EvaluateFilters } from "@/domain/research/evaluate";

import type { EvaluationView, LotTarget } from "../types";
import { EvaluateAnswer } from "./evaluate-answer";

vi.mock("./research-nav-button", () => ({
  ResearchNavButton: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

const BASE_ORIGINS = { financiamento: 5, seguradora: 3, frota: 2, orgao_publico: 0, outros: 0 };
const BASE_CONDITIONS = { "sem-monta": 10, pequena: 4, media: 1, grande: 0, sucata: 0 };

function makeFilters(overrides: Partial<EvaluateFilters> = {}): EvaluateFilters {
  return {
    ...DEFAULT_EVALUATE_FILTERS,
    vehicle: { brand: "CHEVROLET", model: "ONIX" },
    ...overrides,
  };
}

function makeEvaluation(overrides: Partial<EvaluationView> = {}): EvaluationView {
  return {
    level: "model",
    comparables: [],
    answer: {
      kind: "band",
      n: 12,
      median: cents(4_200_000),
      low: cents(3_900_000),
      high: cents(4_500_000),
      confidence: "high",
      marketRatio: 0.82,
      from: new Date("2026-06-01T00:00:00Z"),
      to: new Date("2026-12-01T00:00:00Z"),
    },
    excluded: 0,
    loosen: [],
    families: [],
    versions: [],
    origins: BASE_ORIGINS,
    conditions: BASE_CONDITIONS,
    years: [
      { year: 2024, n: 5 },
      { year: 2023, n: 4 },
      { year: 2022, n: 2 },
      { year: 2021, n: 1 },
    ],
    modelSales: 12,
    versionLabels: {},
    liquidity: {
      sellThroughRate: 0.72,
      conditionalRate: 0.1,
      unsoldRate: 0.18,
      soldCount: 18,
      decidedCount: 25,
      medianBidCount: 14,
      scope: "category",
    },
    escalation24h: {
      medianShareAt24h: 0.85,
      last24hShare: 0.15,
      n: 9,
      scope: "model",
    },
    ...overrides,
  };
}

const LOT_TARGET: LotTarget = {
  id: "lot-1",
  label: "Lote 015 · Chevrolet Onix",
  target: {
    brand: "CHEVROLET",
    model: "ONIX",
    category: "CAR",
    modelYear: 2023,
    mileageKm: 35_000,
    fipeCode: "004500-1",
    damageLevel: null,
    marketValue: cents(5_200_000),
    origin: "financiamento",
  },
  endsAt: new Date("2026-12-10T15:00:00Z"),
  currentBid: cents(4_000_000),
  maxBid: cents(4_700_000),
};

describe("EvaluateAnswer", () => {
  it("renderiza faixa típica, sinais de liquidez/escalada, comparação de lote e anos misturados", () => {
    const html = renderToStaticMarkup(
      <EvaluateAnswer
        filters={makeFilters({ excluded: ["sale-1"] })}
        evaluation={makeEvaluation({ excluded: 1 })}
        lot={LOT_TARGET}
        actions={<button type="button">Criar monitor</button>}
      />,
    );

    expect(html).toContain("Faixa típica de arremate");
    expect(html).toContain("Taxa de venda");
    expect(html).toContain("(categoria)");
    expect(html).toContain("Escalada 24h");
    expect(html).toContain("Seu limite");
    expect(html).toContain("Lance atual do lote");
    expect(html).toContain("junta 4 anos-modelo");
    expect(html).toContain("Só 2024 (5 vendas)");
    expect(html).toContain("sem as 1 venda que você tirou");
    expect(html).toContain("Voltar para a conta");
    expect(html).toContain("Sem monta declarada: avaria não informada pela fonte");
    expect(html).toContain("Criar monitor");
  });

  it("renderiza confiança baixa quando não há mistura de anos", () => {
    const html = renderToStaticMarkup(
      <EvaluateAnswer
        filters={makeFilters({ yearFrom: 2022, yearTo: 2024 })}
        evaluation={makeEvaluation({
          years: [{ year: 2023, n: 6 }],
          answer: {
            kind: "band",
            n: 6,
            median: cents(4_000_000),
            low: cents(3_000_000),
            high: cents(5_200_000),
            confidence: "low",
            marketRatio: null,
            from: new Date("2026-06-01T00:00:00Z"),
            to: new Date("2026-12-01T00:00:00Z"),
          },
        })}
        actions={<span>Ações</span>}
      />,
    );

    expect(html).toContain("faixa larga, erro ~25%");
    expect(html).toContain("refine versão FIPE ou km em Mais filtros");
    expect(html).not.toContain("junta ");
  });

  it("renderiza amostra insuficiente com opções de afrouxar filtros e restauração de excluídas", () => {
    const emptyHtml = renderToStaticMarkup(
      <EvaluateAnswer
        filters={makeFilters()}
        evaluation={makeEvaluation({
          answer: { kind: "few", n: 0, needed: 5 },
          loosen: [{ change: "km", n: 8 }],
        })}
        actions={<span>Monitor</span>}
      />,
    );
    expect(emptyHtml).toContain("Nenhuma venda neste recorte");
    expect(emptyHtml).toContain("Afrouxe um filtro para ver as vendas parecidas.");

    const fewHtml = renderToStaticMarkup(
      <EvaluateAnswer
        filters={makeFilters()}
        evaluation={makeEvaluation({
          excluded: 2,
          answer: { kind: "few", n: 3, needed: 5 },
          loosen: [{ change: "years", n: 9 }],
        })}
        actions={<span>Monitor</span>}
      />,
    );
    expect(fewHtml).toContain("Só 3 vendas neste recorte: pouco para uma faixa");
    expect(fewHtml).toContain("Voltar as 2 vendas excluídas para a conta");
  });
});
