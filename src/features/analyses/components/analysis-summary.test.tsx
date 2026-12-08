import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { AnalysisInputs } from "@/domain/finance/calculator";
import { bps, cents } from "@/domain/money";
import type { LotMarketReference } from "@/features/research/types";

import { liveSummary } from "../summary-model";
import { AnalysisSummary } from "./analysis-summary";

const VIABLE_INPUTS: AnalysisInputs = {
  marketValue: cents(8_000_000),
  repairCost: cents(300_000),
  documentationCost: cents(150_000),
  transportCost: cents(100_000),
  tiresCost: cents(0),
  serviceCost: cents(80_000),
  otherFees: cents(50_000),
  debtsCost: cents(0),
  sellingCost: cents(120_000),
  taxCost: cents(0),
  commissionMode: "percentage",
  commissionFixed: null,
  commissionRateBps: bps(500),
  riskReserve: null,
  riskReserveRateBps: bps(500),
  desiredMargin: null,
  desiredMarginRateBps: bps(1500),
};

const MARKET_REF: LotMarketReference = {
  level: "model",
  scope: "Honda Civic · 2020 a 2022 · Sem monta declarada",
  href: "/mercado?marca=HONDA&modelo=CIVIC",
  sales: [
    { id: "s1", finalBid: cents(4_800_000) },
    { id: "s2", finalBid: cents(5_100_000) },
    { id: "s3", finalBid: cents(5_400_000) },
    { id: "s4", finalBid: cents(5_700_000) },
    { id: "s5", finalBid: cents(6_000_000) },
  ],
  band: {
    low: cents(5_000_000),
    median: cents(5_400_000),
    high: cents(5_800_000),
    confidence: "high",
  },
  variants: [
    {
      level: "model",
      label: "Modelo base",
      scope: "Honda Civic",
      href: "/mercado?marca=HONDA&modelo=CIVIC",
      sales: [{ id: "s1", finalBid: cents(5_400_000) }],
      band: { low: cents(5_000_000), median: cents(5_400_000), high: cents(5_800_000), confidence: "high" },
    },
    {
      level: "version",
      label: "Versão EXL",
      scope: "Honda Civic EXL",
      href: "/mercado?marca=HONDA&modelo=CIVIC&versao=014088-0",
      sales: [{ id: "s2", finalBid: cents(5_600_000) }],
      band: { low: cents(5_200_000), median: cents(5_600_000), high: cents(5_900_000), confidence: "medium" },
    },
  ],
};

describe("AnalysisSummary", () => {
  it("renderiza cenário viável com composição, atalhos de simulação, ROI e bloco de concorrência", () => {
    const html = renderToStaticMarkup(
      <AnalysisSummary
        model={liveSummary(VIABLE_INPUTS)}
        currentBid={cents(4_500_000)}
        market={MARKET_REF}
        marketNote="Vendas até a fixação."
        expectedHoldDays={60}
      />,
    );

    expect(html).toContain("Lance máximo");
    expect(html).toContain("Valor de venda esperado");
    expect(html).toContain("Comissão no limite");
    expect(html).toContain("Margem estimada no limite");
    expect(html).toContain("Lance atual");
    expect(html).toContain("Mediana");
    expect(html).toContain("P75");
    expect(html).toContain("Margem zero");
    expect(html).toContain("Ponto de equilíbrio (margem R$ 0)");
    expect(html).toContain("ROI sobre custo total");
    expect(html).toContain("%/mês (60 d)");
    expect(html).toContain("de folga");
    expect(html).toContain("Concorrência");
    expect(html).toContain("Vendas até a fixação.");
  });

  it("renderiza cenário sem lance viável com tabela de custos resumida e comparação indisponível", () => {
    const notViable = liveSummary({
      ...VIABLE_INPUTS,
      marketValue: cents(1_000_000),
      repairCost: cents(900_000),
    });

    const html = renderToStaticMarkup(<AnalysisSummary model={notViable} currentBid={null} market={null} />);

    expect(html).toContain("Sem lance viável com estas premissas");
    expect(html).toContain("Reserva para imprevistos");
    expect(html).toContain("Margem desejada");
    expect(html).not.toContain("Concorrência");
  });

  it("renderiza estado incompleto listando os campos pendentes", () => {
    const incomplete = liveSummary({
      ...VIABLE_INPUTS,
      marketValue: null,
      repairCost: null,
    });

    const html = renderToStaticMarkup(<AnalysisSummary model={incomplete} currentBid={null} market={null} />);

    expect(html).toContain("Faltam dados para calcular");
    expect(html).toContain("Valor de venda esperado");
    expect(html).toContain("Reparos");
  });
});
