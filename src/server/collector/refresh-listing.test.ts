import { beforeEach, describe, expect, it, vi } from "vitest";

const findFirstMock = vi.fn();
const updateManyMock = vi.fn();
const municipalityFindUniqueMock = vi.fn();
const markGoneMock = vi.fn();
const recordCheckFailureMock = vi.fn();
const saveListingMock = vi.fn();
const loadActiveRegionsMock = vi.fn();
const syncTrackedLotsMock = vi.fn();
const recordTrackedResultsMock = vi.fn();
const fetchListingMock = vi.fn();

vi.mock("../db", () => ({
  db: {
    lot: { findFirst: (...args: unknown[]) => findFirstMock(...args) },
    listing: { updateMany: (...args: unknown[]) => updateManyMock(...args) },
    municipality: { findUnique: (...args: unknown[]) => municipalityFindUniqueMock(...args) },
  },
}));

vi.mock("./store", () => ({
  loadActiveRegions: (...args: unknown[]) => loadActiveRegionsMock(...args),
  markGone: (...args: unknown[]) => markGoneMock(...args),
  recordCheckFailure: (...args: unknown[]) => recordCheckFailureMock(...args),
  saveListing: (...args: unknown[]) => saveListingMock(...args),
}));

vi.mock("./lots", () => ({
  syncTrackedLots: (...args: unknown[]) => syncTrackedLotsMock(...args),
  recordTrackedResults: (...args: unknown[]) => recordTrackedResultsMock(...args),
}));

vi.mock("@/sources", () => ({
  SOURCES: [
    {
      id: "leilo",
      name: "Leilo",
      baseUrl: "https://leilo.com.br",
      listingUrl: (id: string) => `https://leilo.com.br/lote/${id}`,
      fetchListing: (...args: unknown[]) => fetchListingMock(...args),
    },
  ],
}));

import { refreshTrackedListingForOwner } from "./refresh-listing";

const NOW = new Date("2026-11-28T15:00:00Z");
const OLD_CHECK = new Date("2026-11-28T14:50:00Z");

describe("refreshTrackedListingForOwner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    municipalityFindUniqueMock.mockResolvedValue(null);
    loadActiveRegionsMock.mockResolvedValue([]);
    syncTrackedLotsMock.mockResolvedValue(1);
    recordTrackedResultsMock.mockResolvedValue({ recorded: 0, failures: [] });
  });

  it("retorna not_found quando o lote não pertence ao dono", async () => {
    findFirstMock.mockResolvedValue(null);
    const outcome = await refreshTrackedListingForOwner("lot-1", "owner-1", NOW);
    expect(outcome).toEqual({ ok: false, error: { code: "not_found" } });
  });

  it("bloqueia anúncios já com desfecho definitivo quando o lote já está sincronizado", async () => {
    syncTrackedLotsMock.mockResolvedValue(0);
    recordTrackedResultsMock.mockResolvedValue({ recorded: 0, failures: [] });
    findFirstMock.mockResolvedValue({
      id: "lot-1",
      listing: {
        id: "lst-1",
        sourceId: "leilo",
        externalId: "123",
        status: "sold",
        currentBidCents: 2_000_000,
        lastCheckedAt: OLD_CHECK,
        raw: {},
        source: { active: true },
      },
    });
    const outcome = await refreshTrackedListingForOwner("lot-1", "owner-2", NOW);
    expect(outcome).toEqual({ ok: false, error: { code: "already_finalized" } });
    expect(updateManyMock).not.toHaveBeenCalled();
  });

  it("sincroniza o lote do chamador em cooldown quando outro usuário já persistiu o catálogo (lastSeenAt >= lastCheckedAt)", async () => {
    const RECENT_CHECK = new Date("2026-11-28T14:59:30Z");
    findFirstMock.mockResolvedValue({
      id: "lot-b",
      listing: {
        id: "lst-1",
        sourceId: "leilo",
        externalId: "123",
        status: "open",
        currentBidCents: 2_500_000,
        lastSeenAt: RECENT_CHECK,
        lastCheckedAt: RECENT_CHECK,
        raw: {},
        source: { active: true },
      },
    });
    syncTrackedLotsMock.mockResolvedValue(1);

    const outcome = await refreshTrackedListingForOwner("lot-b", "owner-b", NOW);
    expect(outcome).toEqual({
      ok: true,
      value: { currentBid: 2_500_000, status: "open", checkedAt: RECENT_CHECK, lotsUpdated: 1 },
    });
    expect(syncTrackedLotsMock).toHaveBeenCalledWith(new Date(0), { listingId: "lst-1", ownerId: "owner-b" });
    expect(fetchListingMock).not.toHaveBeenCalled();
    expect(updateManyMock).not.toHaveBeenCalled();
  });

  it("não sincroniza dados antigos durante fetch em voo de outro usuário (lastSeenAt < lastCheckedAt)", async () => {
    const IN_FLIGHT_CLAIM = new Date("2026-11-28T14:59:59Z");
    findFirstMock.mockResolvedValue({
      id: "lot-b",
      listing: {
        id: "lst-1",
        sourceId: "leilo",
        externalId: "123",
        status: "open",
        currentBidCents: 1_000_000,
        lastSeenAt: OLD_CHECK,
        lastCheckedAt: IN_FLIGHT_CLAIM,
        raw: {},
        source: { active: true },
      },
    });

    const outcome = await refreshTrackedListingForOwner("lot-b", "owner-b2", NOW);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error.code).toBe("cooldown");
    expect(syncTrackedLotsMock).not.toHaveBeenCalled();
  });

  it("registra resultado pendente sem HTTP quando anúncio já finalizado ainda não gerou resultado para o chamador", async () => {
    findFirstMock.mockResolvedValue({
      id: "lot-c",
      listing: {
        id: "lst-1",
        sourceId: "leilo",
        externalId: "123",
        status: "sold",
        currentBidCents: 2_000_000,
        lastCheckedAt: OLD_CHECK,
        raw: {},
        source: { active: true },
      },
    });
    syncTrackedLotsMock.mockResolvedValue(0);
    recordTrackedResultsMock.mockResolvedValue({ recorded: 1, failures: [] });

    const outcome = await refreshTrackedListingForOwner("lot-c", "owner-c", NOW);
    expect(outcome).toEqual({
      ok: true,
      value: { currentBid: 2_000_000, status: "sold", checkedAt: OLD_CHECK, lotsUpdated: 0 },
    });
    expect(recordTrackedResultsMock).toHaveBeenCalledWith(NOW, { listingId: "lst-1", ownerId: "owner-c" });
    expect(fetchListingMock).not.toHaveBeenCalled();
    expect(updateManyMock).not.toHaveBeenCalled();
  });

  it("impede race condition quando o claim atômico do cooldown retorna 0 linhas", async () => {
    findFirstMock.mockResolvedValue({
      id: "lot-1",
      listing: {
        id: "lst-1",
        sourceId: "leilo",
        externalId: "123",
        status: "open",
        lastCheckedAt: OLD_CHECK,
        raw: {},
        source: { active: true },
      },
    });
    updateManyMock.mockResolvedValue({ count: 0 });
    const outcome = await refreshTrackedListingForOwner("lot-1", "owner-3", NOW);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error.code).toBe("cooldown");
    expect(fetchListingMock).not.toHaveBeenCalled();
  });

  it("trata markGone=false como falha de consulta em vez de encerrado", async () => {
    findFirstMock.mockResolvedValue({
      id: "lot-1",
      listing: {
        id: "lst-1",
        sourceId: "leilo",
        externalId: "123",
        status: "open",
        lastCheckedAt: OLD_CHECK,
        raw: {},
        source: { active: true },
      },
    });
    updateManyMock.mockResolvedValue({ count: 1 });
    fetchListingMock.mockResolvedValue({ ok: false, gone: true, error: "404" });
    markGoneMock.mockResolvedValue(false);

    const outcome = await refreshTrackedListingForOwner("lot-1", "owner-4", NOW, () => NOW.getTime());
    expect(outcome).toEqual({ ok: false, error: { code: "fetch_failed", detail: "404" } });
    expect(recordCheckFailureMock).toHaveBeenCalledWith("leilo", "123", new Date(NOW.getTime() + 1));
  });

  it("retorna status gone quando markGone=true com timestamp posterior ao claim", async () => {
    findFirstMock.mockResolvedValue({
      id: "lot-1",
      listing: {
        id: "lst-1",
        sourceId: "leilo",
        externalId: "123",
        status: "open",
        lastSeenAt: OLD_CHECK,
        lastCheckedAt: OLD_CHECK,
        raw: {},
        source: { active: true },
      },
    });
    updateManyMock.mockResolvedValue({ count: 1 });
    fetchListingMock.mockResolvedValue({ ok: false, gone: true, redirected: true, error: "301" });
    markGoneMock.mockResolvedValue(true);

    const persistedAt = new Date(NOW.getTime() + 1);
    const outcome = await refreshTrackedListingForOwner("lot-1", "owner-5", NOW, () => NOW.getTime());
    expect(outcome).toEqual({
      ok: true,
      value: { currentBid: null, status: "gone", checkedAt: persistedAt, lotsUpdated: 0 },
    });
    expect(recordTrackedResultsMock).toHaveBeenCalledWith(persistedAt, { listingId: "lst-1", ownerId: "owner-5" });
  });

  it("reverte lastCheckedAt quando adapter.fetchListing lança exceção", async () => {
    findFirstMock.mockResolvedValue({
      id: "lot-1",
      listing: {
        id: "lst-1",
        sourceId: "leilo",
        externalId: "123",
        status: "open",
        lastSeenAt: OLD_CHECK,
        lastCheckedAt: OLD_CHECK,
        raw: {},
        source: { active: true },
      },
    });
    updateManyMock.mockResolvedValue({ count: 1 });
    fetchListingMock.mockRejectedValue(new Error("ECONNRESET"));

    const outcome = await refreshTrackedListingForOwner("lot-1", "owner-6", NOW, () => NOW.getTime());
    expect(outcome).toEqual({ ok: false, error: { code: "fetch_failed", detail: "ECONNRESET" } });
    expect(updateManyMock).toHaveBeenLastCalledWith({
      where: { id: "lst-1", lastCheckedAt: NOW },
      data: { lastCheckedAt: OLD_CHECK },
    });
  });

  it("não reverte lastCheckedAt quando syncTrackedLots falha após saveListing já ter persistido", async () => {
    findFirstMock.mockResolvedValue({
      id: "lot-1",
      listing: {
        id: "lst-1",
        sourceId: "leilo",
        externalId: "123",
        status: "open",
        lastSeenAt: OLD_CHECK,
        lastCheckedAt: OLD_CHECK,
        raw: {},
        source: { active: true },
      },
    });
    updateManyMock.mockResolvedValue({ count: 1 });
    fetchListingMock.mockResolvedValue({
      ok: true,
      value: {
        externalId: "123",
        url: "https://leilo.com.br/lote/123",
        lotNumber: "123",
        title: "Honda Fit 2020",
        status: "open",
        currentBid: 2_500_000,
        minimumBid: 2_000_000,
        marketValue: null,
        bidCount: 3,
        endsAt: null,
        startsAt: null,
        sellerName: null,
        location: { city: "São Paulo", state: "SP", address: null, yardName: null },
        vehicle: {
          brand: "HONDA",
          model: "FIT",
          fipeCode: null,
          fipeName: null,
          manufactureYear: 2020,
          modelYear: 2020,
          mileageKm: null,
          fuel: null,
          color: null,
          category: "Carros",
          recoveryType: null,
          hasKey: null,
        },
        condition: { damageLevel: null, flags: [], inspectionResult: null, inspectionNotes: null },
        costs: {
          commissionRate: 500,
          dispatcherFee: null,
          removalFee: null,
          storageFee: null,
          inspectionFee: null,
          otherFees: null,
        },
        auction: { externalId: null, name: null, startsAt: null },
        sourceStatus: null,
        description: null,
        photoUrls: [],
        raw: {},
      },
    });
    saveListingMock.mockResolvedValue(undefined);
    syncTrackedLotsMock.mockRejectedValue(new Error("DB timeout"));

    const outcome = await refreshTrackedListingForOwner("lot-1", "owner-7", NOW, () => NOW.getTime());
    expect(outcome).toEqual({ ok: false, error: { code: "fetch_failed", detail: "DB timeout" } });
    expect(saveListingMock).toHaveBeenCalledWith(
      "leilo",
      expect.objectContaining({ externalId: "123" }),
      expect.objectContaining({ now: new Date(NOW.getTime() + 1) }),
    );
    // Apenas o claim inicial foi chamado; nenhum rollback sobrescreveu o anúncio persistido.
    expect(updateManyMock).toHaveBeenCalledTimes(1);
  });
});
