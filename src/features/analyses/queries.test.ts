import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireUserMock, analysisFindFirstMock, findRelistHistoryMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  analysisFindFirstMock: vi.fn(),
  findRelistHistoryMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/server/auth", () => ({
  requireUser: () => requireUserMock(),
}));

vi.mock("@/server/db", () => ({
  db: {
    analysis: {
      findFirst: (...args: unknown[]) => analysisFindFirstMock(...args),
    },
  },
}));

vi.mock("@/server/market/relist-history", () => ({
  relistListingSelect: { id: true },
  findRelistHistory: (...args: unknown[]) => findRelistHistoryMock(...args),
}));

vi.mock("@/features/research/queries", () => ({
  getLotMarketBands: vi.fn(),
}));

import { getAnalysis } from "./queries";

const NOW = new Date("2026-10-20T12:00:00Z");

function makeAnalysisRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "ana-1",
    version: 1,
    status: "draft",
    marketValueCents: 4_500_000,
    repairCostCents: 300_000,
    documentationCostCents: 150_000,
    transportCostCents: 50_000,
    tiresCostCents: 0,
    serviceCostCents: 0,
    otherFeesCents: 100_000,
    debtsCostCents: 0,
    sellingCostCents: 100_000,
    taxCostCents: 0,
    commissionMode: "percentage",
    commissionFixedCents: null,
    commissionRateBps: 500,
    riskReserveCents: null,
    desiredMarginCents: null,
    riskReserveBps: 500,
    desiredMarginBps: 1500,
    marketReferenceDate: NOW,
    marketReferenceSource: "FIPE - 10%",
    fipeValueCents: 5_000_000,
    fipeReferenceMonth: new Date("2026-10-01T00:00:00Z"),
    fipeReferenceSource: "FIPE",
    expectedHoldDays: 45,
    notes: "Notas",
    knownResultAtCreation: false,
    isViable: null,
    maxBidCents: null,
    totalAtMaxBidCents: null,
    marginAtMaxBidCents: null,
    formulaVersion: 3,
    fixedAt: null,
    marketSnapshot: null,
    createdAt: NOW,
    updatedAt: NOW,
    lot: {
      id: "lot-1",
      lotNumber: "010",
      brand: "HONDA",
      model: "CG 160",
      vehicleVersion: "FAN",
      modelYear: 2022,
      mileageKm: 12_000,
      lotUrl: null,
      currentBidCents: 900_000,
      diligenceChecklist: null,
      auction: { id: "auc-1", name: "Leilão SP", city: "Campinas", state: "SP" },
      analyses: [],
      _count: { results: 0 },
      listing: null,
    },
    ...overrides,
  };
}

describe("analyses/queries getAnalysis", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUserMock.mockResolvedValue({ id: "owner-1" });
    findRelistHistoryMock.mockResolvedValue(null);
  });

  it("retorna null filtrando pelo ownerId quando a análise não existe", async () => {
    analysisFindFirstMock.mockResolvedValue(null);

    await expect(getAnalysis("ana-missing")).resolves.toBeNull();
    expect(analysisFindFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "ana-missing", ownerId: "owner-1" },
      }),
    );
  });

  it("mapeia rascunho sem listing com defaults de veículo e cidade/UF do leilão", async () => {
    analysisFindFirstMock.mockResolvedValue(makeAnalysisRow());

    const detail = await getAnalysis("ana-1");
    expect(detail).not.toBeNull();
    expect(detail?.outputs).toBeNull();
    expect(detail?.listingFipe).toBeNull();
    expect(detail?.openDraftId).toBeNull();
    expect(detail?.vehicle).toEqual({
      isMotorcycle: false,
      damageLevel: null,
      airbagDeployed: false,
      missingParts: false,
    });
    expect(detail?.lot.title).toBe("HONDA CG 160 2022");
    expect(detail?.lot.context).toMatchObject({
      city: "Campinas",
      state: "SP",
      lotUrl: null,
      sourceName: null,
      listingPhotoUrls: [],
      relist: null,
    });
  });

  it("mapeia análise fixada com listing ligado, flags, FIPE, relist e rascunho aberto", async () => {
    const relistHistory = { count: 1, latest: { listingId: "old-1" }, appearances: [] };
    findRelistHistoryMock.mockResolvedValue(relistHistory);
    analysisFindFirstMock.mockResolvedValue(
      makeAnalysisRow({
        status: "fixed",
        isViable: true,
        maxBidCents: 1_200_000,
        totalAtMaxBidCents: 1_500_000,
        marginAtMaxBidCents: 300_000,
        formulaVersion: 3,
        fixedAt: NOW,
        lot: {
          id: "lot-1",
          lotNumber: "010",
          brand: "HONDA",
          model: "CG 160",
          vehicleVersion: "FAN",
          modelYear: 2022,
          mileageKm: 12_000,
          lotUrl: null,
          currentBidCents: 900_000,
          diligenceChecklist: { engine: "ok" },
          auction: { id: "auc-1", name: "Leilão SP", city: "Campinas", state: "SP" },
          analyses: [{ id: "draft-2" }],
          _count: { results: 1 },
          listing: {
            id: "lst-1",
            url: "https://leilo.com.br/lote/10",
            city: "São Paulo",
            state: "SP",
            endsAt: NOW,
            fuel: "Flex",
            category: "Motos",
            hasKey: true,
            recoveryType: "financiamento",
            damageLevel: "medium",
            conditionFlags: ["airbag_deployed", "missing_parts"],
            inspectionResult: "ok",
            inspectionNotes: "Observação",
            photoUrls: ["https://cdn.example.com/1.jpg"],
            marketValueCents: 1_800_000,
            marketValueOrigin: "fipe_version",
            marketValueRefMonth: new Date("2026-10-01T00:00:00Z"),
            source: { name: "Leilo" },
          },
        },
      }),
    );

    const detail = await getAnalysis("ana-1");
    expect(detail?.outputs).toEqual({
      isViable: true,
      maxBid: 1_200_000,
      totalAtMaxBid: 1_500_000,
      marginAtMaxBid: 300_000,
      formulaVersion: 3,
    });
    expect(detail?.vehicle).toEqual({
      isMotorcycle: true,
      damageLevel: "medium",
      airbagDeployed: true,
      missingParts: true,
    });
    expect(detail?.lot.hasResult).toBe(true);
    expect(detail?.openDraftId).toBe("draft-2");
    expect(detail?.listingFipe).toEqual({
      value: 1_800_000,
      source: "Tabela FIPE (casada pelo sistema)",
      refMonth: new Date("2026-10-01T00:00:00Z"),
    });
    expect(detail?.lot.context).toMatchObject({
      lotUrl: "https://leilo.com.br/lote/10",
      sourceName: "Leilo",
      city: "São Paulo",
      state: "SP",
      hasKey: true,
      listingPhotoUrls: ["https://cdn.example.com/1.jpg"],
      relist: relistHistory,
    });
  });
});
