import { beforeEach, describe, expect, it, vi } from "vitest";

import { EMPTY_CONDITION } from "@/domain/listings/condition";
import type { ListingInput } from "@/domain/listings/types";
import type { SourceAdapter } from "@/sources/types";

import type { PoliteFetcher } from "./http";
import { DEADLINE_ERROR } from "./http";

const {
  mockDb,
  mockStore,
  mockSyncTrackedLots,
  mockRecordTrackedResults,
  mockCreateAlerts,
  mockPruneCatalogStorage,
  mockRefreshEngineQualitySnapshot,
  mockEnrichMarketValues,
  mockEnsureFipeCatalog,
} = vi.hoisted(() => ({
  mockDb: {
    collectorRun: {
      updateMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    source: {
      upsert: vi.fn(),
    },
  },
  mockStore: {
    findDueVisits: vi.fn(),
    findKnownIds: vi.fn(),
    findStoredRaw: vi.fn(),
    findTrackedVisits: vi.fn(),
    hasOpenListings: vi.fn(),
    loadActiveRegions: vi.fn(),
    loadPlaceLookup: vi.fn(),
    markGone: vi.fn(),
    markSeen: vi.fn(),
    recordCheckFailure: vi.fn(),
    saveListing: vi.fn(),
  },
  mockSyncTrackedLots: vi.fn(),
  mockRecordTrackedResults: vi.fn(),
  mockCreateAlerts: vi.fn(),
  mockPruneCatalogStorage: vi.fn(),
  mockRefreshEngineQualitySnapshot: vi.fn(),
  mockEnrichMarketValues: vi.fn(),
  mockEnsureFipeCatalog: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({ db: mockDb }));
vi.mock("../env", () => ({ env: { FIPE_LOOKUP: "off", DB_POOL_MAX: 3 } }));
vi.mock("../fipe/catalog", () => ({ createFipeCatalog: vi.fn() }));
vi.mock("../fipe/dataset", () => ({ ensureFipeCatalog: (...args: unknown[]) => mockEnsureFipeCatalog(...args) }));
vi.mock("../fipe/enrich", () => ({ enrichMarketValues: (...args: unknown[]) => mockEnrichMarketValues(...args) }));
vi.mock("../market/engine-quality", () => ({
  refreshEngineQualitySnapshot: (...args: unknown[]) => mockRefreshEngineQualitySnapshot(...args),
}));
vi.mock("./alerts", () => ({ createAlerts: (...args: unknown[]) => mockCreateAlerts(...args) }));
vi.mock("./lots", () => ({
  syncTrackedLots: (...args: unknown[]) => mockSyncTrackedLots(...args),
  recordTrackedResults: (...args: unknown[]) => mockRecordTrackedResults(...args),
}));
vi.mock("./retention", () => ({ pruneCatalogStorage: (...args: unknown[]) => mockPruneCatalogStorage(...args) }));
vi.mock("./store", () => ({
  findDueVisits: (...args: unknown[]) => mockStore.findDueVisits(...args),
  findKnownIds: (...args: unknown[]) => mockStore.findKnownIds(...args),
  findStoredRaw: (...args: unknown[]) => mockStore.findStoredRaw(...args),
  findTrackedVisits: (...args: unknown[]) => mockStore.findTrackedVisits(...args),
  hasOpenListings: (...args: unknown[]) => mockStore.hasOpenListings(...args),
  loadActiveRegions: (...args: unknown[]) => mockStore.loadActiveRegions(...args),
  loadPlaceLookup: (...args: unknown[]) => mockStore.loadPlaceLookup(...args),
  markGone: (...args: unknown[]) => mockStore.markGone(...args),
  markSeen: (...args: unknown[]) => mockStore.markSeen(...args),
  recordCheckFailure: (...args: unknown[]) => mockStore.recordCheckFailure(...args),
  saveListing: (...args: unknown[]) => mockStore.saveListing(...args),
}));

import { runCollection, visitListing } from "./run";

function makeFetcher(overrides: Partial<PoliteFetcher> = {}): PoliteFetcher {
  return {
    requests: 0,
    siteFailing: false,
    resetSiteFailing: vi.fn(),
    get: vi.fn(),
    post: vi.fn(),
    ...overrides,
  };
}

function makeListing(externalId: string): ListingInput {
  return {
    externalId,
    url: `https://fonte.example/lote/${externalId}`,
    lotNumber: externalId,
    title: `HONDA CIVIC 2021 #${externalId}`,
    vehicle: {
      brand: "HONDA",
      model: "CIVIC",
      fipeCode: null,
      fipeName: null,
      modelYear: 2021,
      manufactureYear: 2020,
      mileageKm: 40_000,
      fuel: "Flex",
      color: "Prata",
      category: "Carros",
      recoveryType: null,
      hasKey: true,
    },
    auction: { externalId: "auc-1", name: "Leilão Teste", startsAt: null },
    sellerName: null,
    description: null,
    condition: EMPTY_CONDITION,
    startsAt: null,
    endsAt: null,
    location: { yardName: null, city: "São Paulo", state: "SP", address: null },
    status: "open",
    sourceStatus: "Aberto",
    currentBid: null,
    minimumBid: null,
    bidCount: null,
    marketValue: null,
    costs: {
      commissionRate: null,
      dispatcherFee: null,
      removalFee: null,
      storageFee: null,
      inspectionFee: null,
      otherFees: null,
    },
    photoUrls: [],
    raw: {},
  };
}

function makeSource(overrides: Partial<SourceAdapter> = {}): SourceAdapter {
  return {
    id: "fonte",
    name: "Fonte Teste",
    baseUrl: "https://fonte.example",
    listingUrl: (id) => `https://fonte.example/lote/${id}`,
    discover: vi.fn(async () => ({ listings: [], complete: true, errors: [] })),
    fetchListing: vi.fn(async (_http, id) => ({ ok: true as const, value: makeListing(id) })),
    detailsFromRaw: () => null,
    ...overrides,
  };
}

const FIXED_NOW = new Date("2026-12-07T12:00:00.000Z");

describe("runCollection e visitListing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.collectorRun.updateMany.mockResolvedValue({ count: 0 });
    mockDb.collectorRun.create.mockResolvedValue({ id: "run-1" });
    mockDb.collectorRun.update.mockResolvedValue({});
    mockDb.source.upsert.mockResolvedValue({ active: true });
    mockStore.loadPlaceLookup.mockResolvedValue(() => null);
    mockStore.loadActiveRegions.mockResolvedValue([]);
    mockStore.findKnownIds.mockResolvedValue(new Set<string>());
    mockStore.findTrackedVisits.mockResolvedValue([]);
    mockStore.findDueVisits.mockResolvedValue([]);
    mockStore.findStoredRaw.mockResolvedValue(null);
    mockStore.markSeen.mockResolvedValue(undefined);
    mockStore.hasOpenListings.mockResolvedValue(false);
    mockStore.saveListing.mockResolvedValue("created");
    mockStore.markGone.mockResolvedValue(false);
    mockStore.recordCheckFailure.mockResolvedValue(undefined);
    mockSyncTrackedLots.mockResolvedValue(2);
    mockRecordTrackedResults.mockResolvedValue({ recorded: 1, failures: [] });
    mockCreateAlerts.mockResolvedValue(3);
    mockPruneCatalogStorage.mockResolvedValue({ rawPruned: 4, runsDeleted: 1 });
    mockRefreshEngineQualitySnapshot.mockResolvedValue({ evaluated: 10 });
  });

  it("executa coleta full com sucesso, sincroniza lotes/alertas/manutencao e grava run", async () => {
    const source = makeSource({
      discover: vi.fn(async () => ({
        complete: true,
        errors: [],
        listings: [{ externalId: "1", url: "https://fonte.example/lote/1", lastModified: null }],
      })),
    });
    const fetcher = makeFetcher({ requests: 2 });

    const summary = await runCollection({
      sources: [source],
      mode: "full",
      fipe: null,
      createFetcher: () => fetcher,
      now: () => FIXED_NOW,
    });

    expect(summary.status).toBe("succeeded");
    expect(summary.lotsUpdated).toBe(2);
    expect(summary.resultsRecorded).toBe(1);
    expect(summary.alertsCreated).toBe(3);
    expect(summary.maintenance).toEqual({ rawPruned: 4, runsDeleted: 1 });
    expect(summary.sources).toEqual([
      {
        runId: "run-1",
        sourceId: "fonte",
        status: "succeeded",
        requests: 2,
        discovered: 1,
        created: 1,
        updated: 0,
        failed: 0,
        errors: [],
      },
    ]);
    expect(mockDb.collectorRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "run-1" },
        data: expect.objectContaining({ status: "succeeded", created: 1, alertsCreated: 3 }),
      }),
    );
  });

  it("no modo tracked marca idle quando nao ha acompanhados e atualiza acompanhados sem criar collectorRun", async () => {
    const idleSource = makeSource({ id: "vazia" });
    const activeSource = makeSource({ id: "ativa" });
    mockStore.findTrackedVisits.mockResolvedValueOnce([]).mockResolvedValueOnce([{ externalId: "99", url: "u" }]);
    mockStore.saveListing.mockResolvedValue("updated");

    const summary = await runCollection({
      sources: [idleSource, activeSource],
      mode: "tracked",
      createFetcher: () => makeFetcher({ requests: 1 }),
      now: () => FIXED_NOW,
    });

    expect(mockDb.collectorRun.create).not.toHaveBeenCalled();
    expect(mockPruneCatalogStorage).not.toHaveBeenCalled();
    expect(mockRefreshEngineQualitySnapshot).not.toHaveBeenCalled();
    expect(summary.sources.map((s) => ({ id: s.sourceId, status: s.status, updated: s.updated }))).toEqual([
      { id: "vazia", status: "idle", updated: 0 },
      { id: "ativa", status: "succeeded", updated: 1 },
    ]);
  });

  it("marca fonte inativa como skipped sem descobrir ou visitar", async () => {
    mockDb.source.upsert.mockResolvedValue({ active: false });
    const discover = vi.fn();
    const summary = await runCollection({
      sources: [makeSource({ discover })],
      mode: "full",
      fipe: null,
      createFetcher: () => makeFetcher(),
      now: () => FIXED_NOW,
    });

    expect(discover).not.toHaveBeenCalled();
    expect(summary.status).toBe("succeeded");
    expect(summary.sources[0]?.status).toBe("skipped");
  });

  it("interrompe fonte apos 10 falhas seguidas do site e sinaliza falha sistemica", async () => {
    const listings = Array.from({ length: 12 }, (_, idx) => ({
      externalId: String(idx + 1),
      url: `https://fonte.example/lote/${idx + 1}`,
      lastModified: null,
    }));
    const fetcher = makeFetcher({ siteFailing: true, requests: 10 });
    const source = makeSource({
      discover: vi.fn(async () => ({ listings, complete: true, errors: [] })),
      fetchListing: vi.fn(async () => ({ ok: false as const, gone: false, error: "HTTP 503" })),
    });

    const summary = await runCollection({
      sources: [source],
      mode: "full",
      fipe: null,
      createFetcher: () => fetcher,
      now: () => FIXED_NOW,
    });

    expect(summary.status).toBe("failed");
    const run = summary.sources[0];
    expect(run?.status).toBe("failed");
    expect(run?.failed).toBe(11);
    expect(run?.errors.at(-1)?.error).toContain("10 falhas seguidas; 2 anúncios ficaram para a próxima execução");
  });

  it("encerra imediatamente ao encontrar DEADLINE_ERROR sem penalizar anuncio devido", async () => {
    const source = makeSource({
      discover: vi.fn(async () => ({
        listings: [
          { externalId: "1", url: "https://fonte.example/lote/1", lastModified: null },
          { externalId: "2", url: "https://fonte.example/lote/2", lastModified: null },
        ],
        complete: true,
        errors: [],
      })),
      fetchListing: vi.fn(async () => ({ ok: false as const, gone: false, error: DEADLINE_ERROR })),
    });
    mockStore.findDueVisits.mockResolvedValue([{ externalId: "1", url: "u" }]);

    const summary = await runCollection({
      sources: [source],
      mode: "full",
      fipe: null,
      createFetcher: () => makeFetcher(),
      now: () => FIXED_NOW,
    });

    expect(mockStore.recordCheckFailure).not.toHaveBeenCalled();
    expect(summary.sources[0]?.status).toBe("failed");
    expect(summary.sources[0]?.errors.at(-1)?.error).toContain(DEADLINE_ERROR);
  });

  it("visitListing trata anuncio encerrado/redirecionado via markGone e rejeita violacao de contrato", async () => {
    const fetcher = makeFetcher();
    const context = { now: FIXED_NOW, place: () => null, regions: [] };

    mockStore.markGone.mockResolvedValueOnce(true);
    const goneSource = makeSource({
      fetchListing: vi.fn(async () => ({ ok: false as const, gone: true, error: "HTTP 404" })),
    });
    expect(await visitListing(goneSource, fetcher, "1", context, FIXED_NOW)).toEqual({ ok: true, value: "updated" });

    mockStore.markGone.mockResolvedValueOnce(false);
    const redirectedSource = makeSource({
      fetchListing: vi.fn(async () => ({ ok: false as const, gone: true, redirected: true, error: "redirect" })),
    });
    expect(await visitListing(redirectedSource, fetcher, "1", context, FIXED_NOW)).toEqual({
      ok: true,
      value: "skipped",
    });

    const badContractSource = makeSource({
      fetchListing: vi.fn(async () => ({ ok: true as const, value: makeListing("OUTRO-ID") })),
    });
    const invalid = await visitListing(badContractSource, fetcher, "1", context, FIXED_NOW);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error).toContain("página de outro anúncio");
  });
});
