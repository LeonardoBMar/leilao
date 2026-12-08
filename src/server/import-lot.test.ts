import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  userPreferenceFindUniqueMock,
  transactionMock,
  isUniqueViolationMock,
  lookupVehicleFipeMock,
  fetchExternalLotHtmlMock,
  getRecentEstimateIndexMock,
} = vi.hoisted(() => ({
  userPreferenceFindUniqueMock: vi.fn(),
  transactionMock: vi.fn(),
  isUniqueViolationMock: vi.fn(),
  lookupVehicleFipeMock: vi.fn(),
  fetchExternalLotHtmlMock: vi.fn(),
  getRecentEstimateIndexMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/server/db", () => ({
  db: {
    userPreference: { findUnique: (...args: unknown[]) => userPreferenceFindUniqueMock(...args) },
    $transaction: (...args: unknown[]) => transactionMock(...args),
  },
  isUniqueViolation: (error: unknown) => isUniqueViolationMock(error),
}));

vi.mock("@/server/fipe/lookup", () => ({
  lookupVehicleFipe: (...args: unknown[]) => lookupVehicleFipeMock(...args),
}));

vi.mock("@/server/import-fetch", () => ({
  fetchExternalLotHtml: (...args: unknown[]) => fetchExternalLotHtmlMock(...args),
}));

vi.mock("@/server/market/sold-sales", () => ({
  getRecentEstimateIndex: (...args: unknown[]) => getRecentEstimateIndexMock(...args),
}));

import { buildEstimateIndex } from "@/domain/listings/estimates";
import { bps, cents } from "@/domain/money";

import { type ExternalLotCreateInput, importExternalLotForOwner, previewExternalLot } from "./import-lot";

function makeInput(overrides: Partial<ExternalLotCreateInput> = {}): ExternalLotCreateInput {
  return {
    auctioneer: "Freitas Leiloeiro",
    auctionName: "Leilão 999 · ABC1D23",
    lotNumber: "042",
    brand: "HONDA",
    model: "CIVIC",
    vehicleVersion: "EXL 2.0",
    manufactureYear: 2020,
    modelYear: 2021,
    mileageKm: 45_000,
    fuel: "Flex",
    damageLevel: null,
    isMotorcycle: false,
    currentBidCents: cents(5_000_000),
    commissionRateBps: bps(500),
    otherFeesCents: cents(150_000),
    fipeValueCents: null,
    fipeRefMonth: null,
    city: "São Paulo",
    state: "SP",
    startsAt: new Date("2026-12-10T12:00:00Z"),
    lotUrl: "https://example.com/lote/42",
    notes: "Sem detalhes",
    ...overrides,
  };
}

describe("import-lot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    userPreferenceFindUniqueMock.mockResolvedValue(null);
    lookupVehicleFipeMock.mockResolvedValue(null);
    getRecentEstimateIndexMock.mockResolvedValue(buildEstimateIndex([]));
    isUniqueViolationMock.mockReturnValue(false);
  });

  describe("previewExternalLot", () => {
    it("retorna erro quando rawText está vazio e o fetch da URL falha", async () => {
      fetchExternalLotHtmlMock.mockResolvedValue({ ok: false, error: "blocked_by_site" });
      const outcome = await previewExternalLot({ url: "https://example.com/lote/1", rawText: "   " });
      expect(outcome).toEqual({ ok: false, error: "blocked_by_site" });
    });

    it("busca HTML da URL quando não há rawText e consulta FIPE/mercado quando identifica veículo", async () => {
      fetchExternalLotHtmlMock.mockResolvedValue({
        ok: true,
        value: { url: "https://example.com/final", html: "HONDA CIVIC 2021 2020/2021 FLEX R$ 80.000,00" },
      });
      lookupVehicleFipeMock.mockResolvedValue({
        value: cents(9_500_000),
        fipeCode: "014001-0",
        refMonth: new Date("2026-10-01T00:00:00Z"),
        origin: "fipe_version",
        label: "Civic EXL 2.0",
      });

      const outcome = await previewExternalLot({ url: "https://example.com/lote/1" });
      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        expect(outcome.value.fipe?.fipeCode).toBe("014001-0");
        expect(outcome.value.suggestedLotNumber).toMatch(/^IMP-\d{4}-[A-Z0-9]{4}$/);
        expect(getRecentEstimateIndexMock).toHaveBeenCalledTimes(1);
      }
    });

    it("não consulta o índice de estimativas quando falta marca/modelo/ano", async () => {
      const outcome = await previewExternalLot({ rawText: "Lote sem dados de veículo" });
      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        expect(outcome.value.market).toBeNull();
      }
      expect(getRecentEstimateIndexMock).not.toHaveBeenCalled();
    });
  });

  describe("importExternalLotForOwner", () => {
    it("cria leilão, lote e rascunho v1 com FIPE automática e overrides do dono", async () => {
      userPreferenceFindUniqueMock.mockResolvedValue({
        buyerProfile: "investor",
        desiredMarginRateBps: 1500,
        riskReserveRateBps: 300,
        documentationCost: 120_000,
        towBase: 20_000,
        towPerKm: 500,
        towUnknownDistance: 40,
        saleDiscountNoneBps: 1200,
        saleDiscountSmallBps: 1500,
        saleDiscountMediumBps: 2500,
        saleDiscountLargeBps: 3500,
      });
      lookupVehicleFipeMock.mockResolvedValue({
        value: cents(10_000_000),
        fipeCode: "014001-0",
        refMonth: new Date("2026-10-01T00:00:00Z"),
        origin: "fipe_version",
        label: "Civic EXL",
      });

      const auctionFindFirst = vi.fn().mockResolvedValue(null);
      const auctionCreate = vi.fn().mockResolvedValue({ id: "auc-1" });
      const lotCreate = vi.fn().mockResolvedValue({ id: "lot-1" });
      const analysisCreate = vi.fn().mockResolvedValue({ id: "ana-1" });
      transactionMock.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) =>
        callback({
          auction: { findFirst: auctionFindFirst, create: auctionCreate },
          lot: { create: lotCreate },
          analysis: { create: analysisCreate },
        }),
      );

      const outcome = await importExternalLotForOwner(
        "owner-1",
        makeInput({
          vehicleVersion: "EXL PLACA ABC1D23",
          notes: "Placa: ABC1D23",
        }),
      );

      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        expect(outcome.value.auctionId).toBe("auc-1");
        expect(outcome.value.lotId).toBe("lot-1");
        expect(outcome.value.analysisId).toBe("ana-1");
        expect(outcome.value.fipeCents).toBe(10_000_000);
        expect(outcome.value.isViable).toBe(true);
        expect(outcome.value.maxBidCents).toBeGreaterThan(0);
      }

      expect(auctionCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            ownerId: "owner-1",
            name: expect.not.stringContaining("ABC1D23"),
          }),
        }),
      );
      expect(lotCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            ownerId: "owner-1",
            isFollowed: true,
            vehicleVersion: expect.not.stringContaining("ABC1D23"),
            notes: expect.not.stringContaining("ABC1D23"),
          }),
        }),
      );
      expect(analysisCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            ownerId: "owner-1",
            fipeValueCents: 10_000_000,
            fipeReferenceSource: "Tabela FIPE (casada na importação)",
            notes: expect.stringContaining("Freitas Leiloeiro"),
          }),
        }),
      );
    });

    it("reaproveita leilão existente, pula lookup FIPE quando informada e devolve maxBid null sem FIPE", async () => {
      const auctionFindFirst = vi.fn().mockResolvedValue({ id: "existing-auc" });
      const auctionCreate = vi.fn();
      const lotCreate = vi.fn().mockResolvedValue({ id: "lot-2" });
      const analysisCreate = vi.fn().mockResolvedValue({ id: "ana-2" });
      transactionMock.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) =>
        callback({
          auction: { findFirst: auctionFindFirst, create: auctionCreate },
          lot: { create: lotCreate },
          analysis: { create: analysisCreate },
        }),
      );

      const providedOutcome = await importExternalLotForOwner(
        "owner-2",
        makeInput({
          fipeValueCents: cents(8_000_000),
          fipeRefMonth: new Date("2026-09-01T00:00:00Z"),
        }),
      );

      expect(providedOutcome.ok).toBe(true);
      expect(lookupVehicleFipeMock).not.toHaveBeenCalled();
      expect(auctionCreate).not.toHaveBeenCalled();
      expect(analysisCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ fipeReferenceSource: "Informada na importação" }),
        }),
      );

      const noFipeOutcome = await importExternalLotForOwner(
        "owner-2",
        makeInput({
          isMotorcycle: true,
          currentBidCents: null,
          commissionRateBps: null,
          otherFeesCents: null,
          startsAt: null,
          notes: null,
          vehicleVersion: null,
        }),
      );
      expect(noFipeOutcome).toEqual({
        ok: true,
        value: expect.objectContaining({ fipeCents: null, maxBidCents: null, isViable: null }),
      });
    });

    it("retorna duplicate_lot_number em violação de unicidade e propaga erros inesperados", async () => {
      const uniqueErr = new Error("unique");
      transactionMock.mockRejectedValueOnce(uniqueErr);
      isUniqueViolationMock.mockReturnValueOnce(true);

      await expect(importExternalLotForOwner("owner-1", makeInput())).resolves.toEqual({
        ok: false,
        error: "duplicate_lot_number",
      });

      const dbErr = new Error("connection lost");
      transactionMock.mockRejectedValueOnce(dbErr);
      isUniqueViolationMock.mockReturnValueOnce(false);

      await expect(importExternalLotForOwner("owner-1", makeInput())).rejects.toThrow("connection lost");
    });
  });
});
