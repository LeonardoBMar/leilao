import { beforeEach, describe, expect, it, vi } from "vitest";

import { cents } from "@/domain/money";

const { mockRequireUser, mockDb, mockGetUserPreferences } = vi.hoisted(() => ({
  mockRequireUser: vi.fn(),
  mockDb: {
    lot: { findFirst: vi.fn() },
    result: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
  mockGetUserPreferences: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth", () => ({ requireUser: () => mockRequireUser() }));
vi.mock("@/server/db", () => ({ db: mockDb }));
vi.mock("@/features/preferences/queries", () => ({
  getUserPreferences: () => mockGetUserPreferences(),
}));

import { getCostCalibration, getLotPostAuctionContext, getPortfolioOverview } from "./queries";

const USER_ID = "00000000-0000-4000-8000-000000000099";
const LOT_ID_1 = "00000000-0000-4000-8000-000000000001";
const LOT_ID_2 = "00000000-0000-4000-8000-000000000002";
const LOT_ID_3 = "00000000-0000-4000-8000-000000000003";
const RES_ID_1 = "00000000-0000-4000-8000-000000000101";
const RES_ID_2 = "00000000-0000-4000-8000-000000000102";
const RES_ID_3 = "00000000-0000-4000-8000-000000000103";

function makeFixedAnalysis(overrides: Record<string, unknown> = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000201",
    version: 2,
    status: "fixed" as const,
    formulaVersion: 1,
    marketValueCents: 6_000_000,
    repairCostCents: 300_000,
    documentationCostCents: 150_000,
    transportCostCents: 80_000,
    tiresCostCents: 0,
    serviceCostCents: 50_000,
    otherFeesCents: 40_000,
    debtsCostCents: 0,
    sellingCostCents: 0,
    taxCostCents: 0,
    commissionMode: "percentage" as const,
    commissionFixedCents: null,
    commissionRateBps: 500,
    riskReserveCents: null,
    desiredMarginCents: null,
    riskReserveBps: 500,
    desiredMarginBps: 1500,
    ...overrides,
  };
}

describe("post-auction queries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUser.mockResolvedValue({ id: USER_ID, email: "user@example.com" });
    mockGetUserPreferences.mockResolvedValue({ costOverrides: {} });
  });

  describe("getLotPostAuctionContext", () => {
    it("devolve null para lote inexistente ou nao arrematado pelo usuario", async () => {
      mockDb.lot.findFirst.mockResolvedValueOnce(null);
      expect(await getLotPostAuctionContext(LOT_ID_1)).toBeNull();
      expect(mockDb.lot.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: LOT_ID_1, ownerId: USER_ID } }),
      );

      mockDb.lot.findFirst.mockResolvedValueOnce({
        id: LOT_ID_1,
        results: [{ outcome: "sold", personalOutcome: "bid_not_won", finalBidCents: 3_500_000 }],
        postAuction: null,
        expenses: [],
      });
      expect(await getLotPostAuctionContext(LOT_ID_1)).toBeNull();
    });

    it("calcula PnL realizado, despesas, vencimento em aberto e planejado de analise fixada", async () => {
      const yesterday = new Date(Date.now() - 86_400_000 * 3);
      mockDb.lot.findFirst.mockResolvedValueOnce({
        id: LOT_ID_1,
        results: [
          {
            outcome: "sold",
            personalOutcome: "won",
            finalBidCents: 4_000_000,
            eventAt: new Date("2026-10-01T12:00:00Z"),
            recordedAt: new Date("2026-10-01T12:00:00Z"),
            analysis: makeFixedAnalysis(),
          },
        ],
        postAuction: {
          status: "preparing",
          paymentDueAt: yesterday,
          paidAt: null,
          pickedUpAt: null,
          docReceivedAt: null,
          listedAt: null,
          soldAt: null,
          salePriceCents: null,
          privatePlate: "ABC1D23",
          notes: "Trocar para-choque",
          updatedAt: new Date("2026-10-02T12:00:00Z"),
        },
        expenses: [
          {
            id: "exp-1",
            category: "repair",
            description: "Funilaria",
            amountCents: 250_000,
            incurredAt: new Date("2026-10-03T00:00:00Z"),
          },
        ],
      });

      const ctx = await getLotPostAuctionContext(LOT_ID_1);
      expect(ctx).not.toBeNull();
      expect(ctx?.analysisVersion).toBe(2);
      expect(ctx?.isPaymentOverdue).toBe(true);
      expect(ctx?.pnl.totalExpenses).toBe(cents(250_000));
      expect(ctx?.pnl.totalInvested).toBe(cents(4_250_000));
      expect(ctx?.pnl.plannedTotalWithoutReserve).not.toBeNull();
      expect(ctx?.record.status).toBe("preparing");
      expect(ctx?.record.salePrice).toBeNull();
    });
  });

  describe("getPortfolioOverview", () => {
    it("retorna carteira vazia quando nao ha lotes arrematados", async () => {
      mockDb.$queryRaw.mockResolvedValueOnce([]);
      const overview = await getPortfolioOverview();
      expect(overview.items).toEqual([]);
      expect(overview.summary.inProgressCount).toBe(0);
      expect(overview.summary.soldCount).toBe(0);
    });

    it("ordena ativos vencidos antes dos ativos em dia e vendidos por data decrescente", async () => {
      mockDb.$queryRaw.mockResolvedValueOnce([{ id: RES_ID_1 }, { id: RES_ID_2 }, { id: RES_ID_3 }]);
      const pastDue = new Date("2025-01-01T00:00:00Z");
      const futureDue = new Date("2099-01-01T00:00:00Z");

      mockDb.result.findMany.mockResolvedValueOnce([
        {
          lotId: LOT_ID_1,
          personalOutcome: "won",
          finalBidCents: 5_000_000,
          eventAt: new Date("2026-09-01T12:00:00Z"),
          recordedAt: new Date("2026-09-01T12:00:00Z"),
          lot: {
            lotNumber: "001",
            brand: "VW",
            model: "GOL",
            modelYear: 2020,
            auction: { name: "Leilão A" },
            postAuction: {
              status: "sold",
              paymentDueAt: null,
              paidAt: new Date("2026-09-02T12:00:00Z"),
              listedAt: null,
              soldAt: new Date("2026-10-01T00:00:00Z"),
              salePriceCents: 6_200_000,
            },
            expenses: [{ category: "repair", amountCents: 200_000 }],
          },
        },
        {
          lotId: LOT_ID_2,
          personalOutcome: "won",
          finalBidCents: 3_000_000,
          eventAt: new Date("2026-10-10T12:00:00Z"),
          recordedAt: new Date("2026-10-10T12:00:00Z"),
          lot: {
            lotNumber: "002",
            brand: "FIAT",
            model: "ARGO",
            modelYear: 2021,
            auction: { name: "Leilão B" },
            postAuction: {
              status: "acquired",
              paymentDueAt: futureDue,
              paidAt: null,
              listedAt: null,
              soldAt: null,
              salePriceCents: null,
            },
            expenses: [],
          },
        },
        {
          lotId: LOT_ID_3,
          personalOutcome: "won",
          finalBidCents: 4_000_000,
          eventAt: new Date("2026-10-05T12:00:00Z"),
          recordedAt: new Date("2026-10-05T12:00:00Z"),
          lot: {
            lotNumber: "003",
            brand: "HONDA",
            model: "CIVIC",
            modelYear: 2019,
            auction: { name: "Leilão C" },
            postAuction: {
              status: "acquired",
              paymentDueAt: pastDue,
              paidAt: null,
              listedAt: null,
              soldAt: null,
              salePriceCents: null,
            },
            expenses: [],
          },
        },
      ]);

      const overview = await getPortfolioOverview();
      expect(overview.items.map((item) => item.lotId)).toEqual([LOT_ID_3, LOT_ID_2, LOT_ID_1]);
      expect(overview.summary.inProgressCount).toBe(2);
      expect(overview.summary.soldCount).toBe(1);
      expect(overview.summary.overduePaymentCount).toBe(1);
    });
  });

  describe("getCostCalibration", () => {
    it("retorna vazio quando nao ha lotes vendidos elegiveis com analise previa", async () => {
      mockDb.$queryRaw.mockResolvedValueOnce([]);
      const res = await getCostCalibration();
      expect(res.lots).toEqual([]);
      expect(res.summary.n).toBe(0);
    });

    it("consolida categorias planejadas x reais apenas para lotes vendidos com analise fixada previa", async () => {
      mockDb.$queryRaw.mockResolvedValueOnce([{ id: RES_ID_1 }, { id: RES_ID_2 }]);
      mockDb.result.findMany.mockResolvedValueOnce([
        {
          lotId: LOT_ID_1,
          personalOutcome: "won",
          analysisTiming: "prior",
          finalBidCents: 4_000_000,
          eventAt: new Date("2026-08-01T12:00:00Z"),
          recordedAt: new Date("2026-08-01T12:00:00Z"),
          analysis: makeFixedAnalysis({ repairCostCents: 300_000 }),
          lot: {
            brand: "TOYOTA",
            model: "COROLLA",
            modelYear: 2021,
            postAuction: {
              status: "sold",
              listedAt: new Date("2026-08-20T00:00:00Z"),
              soldAt: new Date("2026-09-15T00:00:00Z"),
              salePriceCents: 6_300_000,
            },
            expenses: [
              { category: "repair", amountCents: 450_000 },
              { category: "auction_commission", amountCents: 200_000 },
            ],
          },
        },
        {
          lotId: LOT_ID_2,
          personalOutcome: "won",
          analysisTiming: "retroactive",
          finalBidCents: 3_000_000,
          eventAt: new Date("2026-08-01T12:00:00Z"),
          recordedAt: new Date("2026-08-01T12:00:00Z"),
          analysis: makeFixedAnalysis(),
          lot: {
            brand: "VW",
            model: "POLO",
            modelYear: 2020,
            postAuction: {
              status: "sold",
              listedAt: null,
              soldAt: new Date("2026-09-10T00:00:00Z"),
              salePriceCents: 5_000_000,
            },
            expenses: [],
          },
        },
      ]);

      const res = await getCostCalibration();
      expect(res.lots).toHaveLength(1);
      expect(res.lots[0]?.lotId).toBe(LOT_ID_1);
      expect(res.lots[0]?.actualByCategory.repair).toBe(cents(450_000));
      expect(res.lots[0]?.actualSalePrice).toBe(cents(6_300_000));
      expect(res.summary.n).toBe(1);
    });
  });
});
