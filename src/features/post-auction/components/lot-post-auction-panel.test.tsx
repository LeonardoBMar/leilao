import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { cents } from "@/domain/money";

import type { LotPostAuctionContext, LotPostAuctionRecord } from "../types";
import { LotPostAuctionPanel } from "./lot-post-auction-panel";

const { getContextMock } = vi.hoisted(() => ({ getContextMock: vi.fn() }));

vi.mock("../queries", () => ({
  getLotPostAuctionContext: getContextMock,
}));

vi.mock("./post-auction-expenses", () => ({
  PostAuctionExpenses: ({ lotId, expenses }: { lotId: string; expenses: readonly unknown[] }) => (
    <div data-expenses-lot={lotId} data-expenses-count={expenses.length} />
  ),
}));

vi.mock("./post-auction-status-form", () => ({
  PostAuctionStatusForm: ({ lotId, record }: { lotId: string; record: LotPostAuctionRecord }) => (
    <div data-status-lot={lotId} data-status={record.status} />
  ),
}));

function makeRecord(overrides: Partial<LotPostAuctionRecord> = {}): LotPostAuctionRecord {
  return {
    status: "in_repair",
    paymentDueAt: new Date("2026-12-05T00:00:00Z"),
    paidAt: null,
    pickedUpAt: null,
    docReceivedAt: null,
    listedAt: null,
    soldAt: null,
    salePrice: null,
    privatePlate: null,
    notes: null,
    updatedAt: new Date("2026-12-06T12:00:00Z"),
    ...overrides,
  };
}

function makeContext(overrides: Partial<LotPostAuctionContext> = {}): LotPostAuctionContext {
  return {
    lotId: "lot-1",
    finalBid: cents(3_000_000),
    acquiredAt: new Date("2026-12-01T12:00:00Z"),
    analysisId: "ana-1",
    analysisVersion: 2,
    record: makeRecord(),
    expenses: [
      {
        id: "exp-1",
        category: "repair",
        description: "Lanternagem",
        amount: cents(250_000),
        incurredAt: new Date("2026-12-03T00:00:00Z"),
      },
    ],
    pnl: {
      finalBid: cents(3_000_000),
      totalExpenses: cents(250_000),
      totalInvested: cents(3_250_000),
      plannedTotalWithoutReserve: cents(3_200_000),
      plannedTotalWithReserve: cents(3_400_000),
      costVariance: cents(50_000),
      byCategory: [
        {
          category: "repair",
          planned: cents(200_000),
          actual: cents(250_000),
          variance: cents(50_000),
          varianceRatio: 0.25,
        },
        {
          category: "documentation",
          planned: cents(150_000),
          actual: cents(100_000),
          variance: cents(-50_000),
          varianceRatio: -0.33,
        },
        { category: "tires", planned: cents(0), actual: cents(0), variance: cents(0), varianceRatio: null },
        { category: "other", planned: null, actual: cents(10_000), variance: null, varianceRatio: null },
      ],
      realizedProfit: null,
      realizedMarginRatio: null,
      realizedRoiRatio: null,
      expectedProfitAtBid: cents(800_000),
      holdDays: 5,
      prepDays: null,
      saleDays: null,
      monthlyRoiRatio: null,
    },
    isPaymentOverdue: true,
    ...overrides,
  };
}

describe("LotPostAuctionPanel", () => {
  beforeEach(() => {
    getContextMock.mockReset();
  });

  it("retorna null quando não há contexto pós-arremate", async () => {
    getContextMock.mockResolvedValue(null);
    expect(await LotPostAuctionPanel({ lotId: "lot-1" })).toBeNull();
  });

  it("renderiza alerta de pagamento em atraso, lucro esperado, desvios e subformulários", async () => {
    getContextMock.mockResolvedValue(makeContext());
    const element = await LotPostAuctionPanel({ lotId: "lot-1" });
    const html = renderToStaticMarkup(element);

    expect(html).toContain("Pós-arremate");
    expect(html).toContain("Em preparação / oficina");
    expect(html).toContain("Base prevista: análise v2");
    expect(html).toContain("Prazo de pagamento venceu");
    expect(html).toContain("Lucro esperado no lance");
    expect(html).toContain("Previsto × realizado por categoria");
    expect(html).toContain("Reparos / oficina / peças");
    expect(html).toContain("Documentação / despachante");
    expect(html).toContain("R$ 0,00");
    expect(html).toContain('data-expenses-count="1"');
    expect(html).toContain('data-status="in_repair"');
  });

  it("renderiza estado vendido sem base prevista, com lucro e ROI realizados", async () => {
    getContextMock.mockResolvedValue(
      makeContext({
        analysisId: null,
        analysisVersion: null,
        isPaymentOverdue: false,
        record: makeRecord({ status: "sold", salePrice: cents(4_500_000) }),
        pnl: {
          finalBid: cents(3_000_000),
          totalExpenses: cents(250_000),
          totalInvested: cents(3_250_000),
          plannedTotalWithoutReserve: null,
          plannedTotalWithReserve: null,
          costVariance: null,
          byCategory: [],
          realizedProfit: cents(-150_000),
          realizedMarginRatio: -0.05,
          realizedRoiRatio: -0.046,
          expectedProfitAtBid: null,
          holdDays: 22,
          prepDays: 8,
          saleDays: 14,
          monthlyRoiRatio: -0.06,
        },
      }),
    );

    const element = await LotPostAuctionPanel({ lotId: "lot-1" });
    const html = renderToStaticMarkup(element);

    expect(html).toContain("Sem base");
    expect(html).toContain("Vincule uma análise fixada no resultado");
    expect(html).toContain("Lucro líquido realizado");
    expect(html).toContain("Margem real");
    expect(html).toContain("22 dias");
    expect(html).not.toContain("Previsto × realizado por categoria");
  });
});
