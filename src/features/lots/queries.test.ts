import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildEstimateIndex } from "@/domain/listings/estimates";
import { cents } from "@/domain/money";

import type { LotFilters } from "./schemas";

const {
  requireUserMock,
  lotFindManyMock,
  lotCountMock,
  lotFindFirstMock,
  auctionFindManyMock,
  auctionCountMock,
  listingGroupByMock,
  getEstimateContextMock,
  getRecentEstimateIndexMock,
  findRelistHistoryMock,
} = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  lotFindManyMock: vi.fn(),
  lotCountMock: vi.fn(),
  lotFindFirstMock: vi.fn(),
  auctionFindManyMock: vi.fn(),
  auctionCountMock: vi.fn(),
  listingGroupByMock: vi.fn(),
  getEstimateContextMock: vi.fn(),
  getRecentEstimateIndexMock: vi.fn(),
  findRelistHistoryMock: vi.fn(),
}));

vi.mock("@/server/auth", () => ({ requireUser: requireUserMock }));
vi.mock("@/server/db", () => ({
  db: {
    lot: {
      findMany: lotFindManyMock,
      count: lotCountMock,
      findFirst: lotFindFirstMock,
    },
    auction: {
      findMany: auctionFindManyMock,
      count: auctionCountMock,
    },
    listing: {
      groupBy: listingGroupByMock,
    },
  },
}));
vi.mock("@/features/listings/queries", () => ({ getEstimateContext: getEstimateContextMock }));
vi.mock("@/server/market/sold-sales", () => ({ getRecentEstimateIndex: getRecentEstimateIndexMock }));
vi.mock("@/server/market/relist-history", () => ({
  findRelistHistory: findRelistHistoryMock,
  relistListingSelect: { id: true },
}));

import {
  getFollowedLotsBase,
  getFollowedLotsOverview,
  getLot,
  getLotsForComparison,
  hasOwnedLot,
  listLots,
  listLotsByAuction,
} from "./queries";

const USER_ID = "01950000-0000-7000-8000-000000000001";
const BASE_FILTERS: LotFilters = {
  search: undefined,
  followedOnly: false,
  analysis: undefined,
  result: undefined,
  archived: false,
  position: undefined,
  timing: undefined,
  sort: "leilao",
  page: 1,
};

function makeListRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "lot-1",
    lotNumber: "001",
    brand: "VW",
    model: "GOL",
    vehicleVersion: "1.0",
    modelYear: 2021,
    isFollowed: false,
    currentBidCents: 3_000_000,
    currentBidObservedAt: new Date("2026-10-01T12:00:00Z"),
    archivedAt: null,
    auction: { id: "auc-1", name: "Leilão SP", startsAt: new Date("2026-10-10T14:00:00Z"), archivedAt: null },
    analyses: [
      { id: "an-draft", status: "draft", isViable: null, maxBidCents: null, version: 2, fixedAt: null },
      {
        id: "an-fixed",
        status: "fixed",
        isViable: true,
        maxBidCents: 3_500_000,
        version: 1,
        fixedAt: new Date("2026-10-01T10:00:00Z"),
      },
    ],
    _count: { results: 0 },
    ...overrides,
  };
}

function makeSampleIndex() {
  const endsAt = new Date("2026-10-01T12:00:00Z");
  const sales = Array.from({ length: 5 }, (_, i) => ({
    id: `sale-${i}`,
    brand: "VW",
    model: "GOL",
    modelYear: 2021,
    mileageKm: 50_000,
    category: "Carros",
    damageLevel: null,
    fipeCode: "005340-6",
    origin: "seguradora" as const,
    endsAt,
    finalBid: cents(3_800_000 + i * 100_000),
    marketValue: cents(5_000_000),
  }));
  return buildEstimateIndex(sales);
}

describe("lots/queries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUserMock.mockResolvedValue({ id: USER_ID, email: "user@example.com" });
    findRelistHistoryMock.mockResolvedValue(null);
  });

  it("listLots usa caminho padrão e mapeia DTO com limite fixado, rascunho e contagem", async () => {
    lotFindManyMock.mockResolvedValue([makeListRow()]);
    lotCountMock.mockResolvedValue(1);

    const page = await listLots(BASE_FILTERS, { auctionId: "auc-1" });

    expect(requireUserMock).toHaveBeenCalledTimes(1);
    expect(lotFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 0,
        take: 25,
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ ownerId: USER_ID }, { auctionId: "auc-1", archivedAt: null }]),
        }),
      }),
    );
    expect(page.total).toBe(1);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      id: "lot-1",
      currentBid: 3_000_000,
      openDraftId: "an-draft",
      hasResult: false,
      limit: { isViable: true, maxBid: 3_500_000, version: 1 },
    });
  });

  it("listLots com sort='folga' e filtro position ordena pela folga e preserva ordem na hidratação", async () => {
    lotFindManyMock
      .mockResolvedValueOnce([
        // Folga 200k
        {
          id: "lot-small-room",
          currentBidCents: 3_300_000,
          analyses: [{ isViable: true, maxBidCents: 3_500_000, version: 1, fixedAt: new Date("2026-10-01T10:00:00Z") }],
        },
        // Folga 1M (maior folga -> deve vir primeiro)
        {
          id: "lot-big-room",
          currentBidCents: 3_000_000,
          analyses: [{ isViable: true, maxBidCents: 4_000_000, version: 1, fixedAt: new Date("2026-10-01T10:00:00Z") }],
        },
        // Acima do limite -> filtrado fora por position="abaixo"
        {
          id: "lot-above",
          currentBidCents: 4_500_000,
          analyses: [{ isViable: true, maxBidCents: 4_000_000, version: 1, fixedAt: new Date("2026-10-01T10:00:00Z") }],
        },
      ])
      .mockResolvedValueOnce([
        makeListRow({ id: "lot-small-room", lotNumber: "002" }),
        makeListRow({ id: "lot-big-room", lotNumber: "001" }),
      ]);

    const page = await listLots({ ...BASE_FILTERS, position: "abaixo", sort: "folga" });

    expect(page.total).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["lot-big-room", "lot-small-room"]);
    expect(lotCountMock).not.toHaveBeenCalled();
  });

  it("listLots com position sem resultados evita segunda consulta de hidratação", async () => {
    lotFindManyMock.mockResolvedValueOnce([
      {
        id: "lot-above",
        currentBidCents: 4_500_000,
        analyses: [{ isViable: true, maxBidCents: 4_000_000, version: 1, fixedAt: new Date("2026-10-01T10:00:00Z") }],
      },
    ]);

    const page = await listLots({ ...BASE_FILTERS, position: "abaixo" });
    expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 25 });
    expect(lotFindManyMock).toHaveBeenCalledTimes(1);
  });

  it("listLotsByAuction filtra por ownerId, projeta positionWhere e agrega catálogo por fonte/leilão", async () => {
    lotFindManyMock.mockResolvedValueOnce([
      {
        id: "lot-1",
        currentBidCents: 2_000_000,
        analyses: [{ isViable: true, maxBidCents: 3_500_000, version: 1, fixedAt: new Date("2026-10-01T10:00:00Z") }],
      },
    ]);
    auctionFindManyMock.mockResolvedValueOnce([
      {
        id: "auc-1",
        name: "Leilão 1",
        auctioneer: "Freitas",
        startsAt: new Date("2026-10-10T14:00:00Z"),
        archivedAt: null,
        sourceId: "freitas",
        externalId: "999",
        lots: [makeListRow()],
      },
    ]);
    auctionCountMock.mockResolvedValueOnce(1);
    listingGroupByMock.mockResolvedValueOnce([{ sourceId: "freitas", auctionExternalId: "999", _count: { _all: 42 } }]);

    const page = await listLotsByAuction({ ...BASE_FILTERS, position: "abaixo" });

    expect(page.total).toBe(1);
    expect(page.groups[0]?.auction.catalog).toEqual({ sourceId: "freitas", externalId: "999", total: 42 });
    expect(page.groups[0]?.lots).toHaveLength(1);
  });

  it("getFollowedLotsBase normaliza fipeCode fallback e marketValue", async () => {
    lotFindManyMock.mockResolvedValueOnce([
      {
        ...makeListRow({ isFollowed: true }),
        lotUrl: "https://example.com/lote/1",
        listing: {
          status: "open",
          url: "https://example.com/lote/1",
          endsAt: new Date("2026-10-15T15:00:00Z"),
          mileageKm: 50_000,
          category: "Carros",
          damageLevel: null,
          fipeCode: null,
          marketValueFipeCode: "005340-6",
          vehicleOrigin: "seguradora",
          marketValueCents: 5_000_000,
        },
      },
    ]);

    const items = await getFollowedLotsBase();

    expect(items).toHaveLength(1);
    expect(items[0]?.listing).toMatchObject({
      isOpen: true,
      fipeCode: "005340-6",
      marketValue: 5_000_000,
    });
  });

  it("getFollowedLotsOverview ordena por endsAt (nulos por último) e conta lotes acima do limite", async () => {
    const now = new Date("2026-10-05T12:00:00Z");
    const index = makeSampleIndex();
    getEstimateContextMock.mockResolvedValueOnce({ index, now });

    // `React.cache` no node pode ou não deduplicar entre testes; aqui mockamos `lotFindManyMock` em ordem.
    lotFindManyMock.mockResolvedValueOnce([
      {
        ...makeListRow({ id: "lot-no-date", isFollowed: true }),
        lotUrl: null,
        listing: null,
      },
      {
        ...makeListRow({
          id: "lot-above-limit",
          isFollowed: true,
          analyses: [
            {
              id: "an-1",
              status: "fixed",
              isViable: true,
              maxBidCents: 3_000_000,
              version: 1,
              fixedAt: new Date("2026-10-01T10:00:00Z"),
            },
          ],
        }),
        lotUrl: "https://example.com/1",
        listing: {
          status: "open",
          url: "https://example.com/1",
          endsAt: new Date("2026-10-06T12:00:00Z"),
          mileageKm: 50_000,
          category: "Carros",
          damageLevel: null,
          fipeCode: "005340-6",
          marketValueFipeCode: null,
          vehicleOrigin: "seguradora",
          marketValueCents: 5_000_000,
        },
      },
    ]);

    const overview = await getFollowedLotsOverview();

    expect(overview.items.map((item) => item.id)).toEqual(["lot-above-limit", "lot-no-date"]);
    expect(overview.items[0]?.fit).toBe("above");
    expect(overview.items[1]?.price).toBeNull();
    expect(overview.aboveLimit).toBe(1);
  });

  it("hasOwnedLot retorna true quando encontra e false quando não encontra", async () => {
    lotFindFirstMock.mockResolvedValueOnce({ id: "lot-1" }).mockResolvedValueOnce(null);

    expect(await hasOwnedLot("lot-1")).toBe(true);
    expect(await hasOwnedLot("lot-other")).toBe(false);
    expect(lotFindFirstMock).toHaveBeenCalledWith({
      where: { id: "lot-1", ownerId: USER_ID },
      select: { id: true },
    });
  });

  it("getLot retorna null quando lote não existe ou é de outro dono", async () => {
    lotFindFirstMock.mockResolvedValueOnce(null);
    expect(await getLot("missing")).toBeNull();
  });

  it("getLot valida noticeAudit (recalculando counts), estima preço e degraus de lance", async () => {
    const index = makeSampleIndex();
    getRecentEstimateIndexMock.mockResolvedValueOnce(index);
    lotFindFirstMock.mockResolvedValueOnce({
      ...makeListRow(),
      manufactureYear: 2020,
      mileageKm: 45_000,
      startingBidCents: 2_500_000,
      lotUrl: "https://example.com/lote/1",
      notes: "Observação",
      updatedAt: new Date("2026-10-02T10:00:00Z"),
      diligenceChecklist: null,
      noticeAudit: {
        auditedAt: "2026-10-01T12:00:00.000Z",
        sourceLabel: "edital.pdf",
        result: {
          findings: [
            { id: "f1", category: "debts", severity: "critical", title: "IPVA", summary: "s", excerpt: "e" },
            { id: "f2", category: "fees", severity: "warning", title: "Taxa", summary: "s", excerpt: "e" },
          ],
          extractedFees: {
            commissionRateBps: 500,
            adminFeesCents: 50_000,
            debtsCapCents: null,
            dailyStorageCents: null,
            paymentDeadlineHours: 24,
            documentDeadlineDays: 10,
          },
          textLength: 1200,
        },
      },
      postAuction: { privatePlate: "ABC1D23" },
      listing: {
        id: "lst-1",
        lastCheckedAt: new Date("2026-10-02T09:00:00Z"),
        endsAt: new Date("2099-10-10T14:00:00Z"),
        status: "open",
        mileageKm: 48_000,
        category: "Carros",
        damageLevel: null,
        fipeCode: "005340-6",
        marketValueFipeCode: null,
        vehicleOrigin: "seguradora",
        marketValueCents: 5_000_000,
        marketValueOrigin: "fipe",
        marketValueRefMonth: new Date("2026-10-01T00:00:00Z"),
        source: { name: "Freitas" },
        observations: [
          { observedAt: new Date("2026-10-01T10:00:00Z"), bidCents: 2_500_000 },
          { observedAt: new Date("2026-10-01T11:00:00Z"), bidCents: 3_000_000 },
        ],
      },
      _count: { results: 0, analyses: 1 },
    });

    const detail = await getLot("lot-1");

    expect(detail).not.toBeNull();
    expect(detail?.noticeAudit?.result.counts).toEqual({ critical: 1, warning: 1, info: 0 });
    expect(detail?.privatePlate).toBe("ABC1D23");
    expect(detail?.tracking?.price?.kind).toBe("comparables");
    expect(detail?.tracking?.bidSteps).toHaveLength(2);
  });

  it("getLot descarta noticeAudit corrompido retornando null", async () => {
    lotFindFirstMock.mockResolvedValueOnce({
      ...makeListRow(),
      manufactureYear: 2020,
      mileageKm: null,
      startingBidCents: null,
      lotUrl: null,
      notes: null,
      updatedAt: new Date("2026-10-02T10:00:00Z"),
      diligenceChecklist: null,
      noticeAudit: { auditedAt: "data-invalida" },
      postAuction: null,
      listing: null,
      _count: { results: 0, analyses: 0 },
    });

    const detail = await getLot("lot-1");
    expect(detail?.noticeAudit).toBeNull();
    expect(getRecentEstimateIndexMock).not.toHaveBeenCalled();
  });

  it("getLotsForComparison deduplica, limita a 4 IDs, preserva ordem e omite ausentes", async () => {
    getRecentEstimateIndexMock.mockResolvedValueOnce(makeSampleIndex());
    lotFindManyMock.mockResolvedValueOnce([
      {
        id: "id-3",
        lotNumber: "003",
        brand: "VW",
        model: "GOL",
        vehicleVersion: null,
        modelYear: 2021,
        manufactureYear: null,
        mileageKm: null,
        isFollowed: true,
        lotUrl: null,
        startingBidCents: null,
        currentBidCents: 2_500_000,
        currentBidObservedAt: null,
        diligenceChecklist: null,
        noticeAudit: {
          auditedAt: "2026-10-01T12:00:00.000Z",
          sourceLabel: "edital.pdf",
          result: {
            findings: [
              { id: "f1", category: "debts", severity: "critical", title: "D1", summary: "s", excerpt: "e" },
              { id: "f2", category: "debts", severity: "critical", title: "D2", summary: "s", excerpt: "e" },
            ],
            extractedFees: {
              commissionRateBps: null,
              adminFeesCents: null,
              debtsCapCents: null,
              dailyStorageCents: null,
              paymentDeadlineHours: null,
              documentDeadlineDays: null,
            },
          },
        },
        auction: { id: "auc-1", name: "Leilão", auctioneer: "Freitas", startsAt: new Date("2026-10-10T14:00:00Z") },
        analyses: [
          {
            id: "an-1",
            status: "fixed",
            version: 1,
            fixedAt: new Date("2026-10-01T10:00:00Z"),
            isViable: true,
            maxBidCents: 3_500_000,
            totalAtMaxBidCents: 4_000_000,
            marginAtMaxBidCents: 600_000,
            expectedHoldDays: 45,
            marketValueCents: 5_000_000,
            fipeValueCents: 5_000_000,
          },
        ],
        listing: null,
        _count: { results: 0 },
      },
      {
        id: "id-1",
        lotNumber: "001",
        brand: "FIAT",
        model: "UNO",
        vehicleVersion: null,
        modelYear: 2020,
        manufactureYear: null,
        mileageKm: null,
        isFollowed: false,
        lotUrl: null,
        startingBidCents: null,
        currentBidCents: null,
        currentBidObservedAt: null,
        diligenceChecklist: null,
        noticeAudit: null,
        auction: { id: "auc-1", name: "Leilão", auctioneer: "Freitas", startsAt: new Date("2026-10-10T14:00:00Z") },
        analyses: [],
        listing: null,
        _count: { results: 0 },
      },
    ]);

    const result = await getLotsForComparison(["id-3", "id-3", "id-missing", "id-1", "id-4", "id-5"]);

    expect(lotFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["id-3", "id-missing", "id-1", "id-4"] }, ownerId: USER_ID },
      }),
    );
    expect(result.items.map((item) => item.id)).toEqual(["id-3", "id-1"]);
    expect(result.items[0]?.noticeCriticalCount).toBe(2);
    expect(result.items[0]?.price?.kind).toBe("comparables");
  });

  it("getLotsForComparison retorna vazio imediatamente se lista vier vazia", async () => {
    const result = await getLotsForComparison([]);
    expect(result.items).toEqual([]);
    expect(lotFindManyMock).not.toHaveBeenCalled();
  });
});
