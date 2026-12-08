import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FipeCatalog } from "./catalog";

const { listingFindManyMock, listingUpdateManyMock, findFipeMatchMock, saveAutoMatchMock, requeueStaleMatchesMock } =
  vi.hoisted(() => ({
    listingFindManyMock: vi.fn(),
    listingUpdateManyMock: vi.fn(),
    findFipeMatchMock: vi.fn(),
    saveAutoMatchMock: vi.fn(),
    requeueStaleMatchesMock: vi.fn(),
  }));

vi.mock("server-only", () => ({}));

vi.mock("../db", () => ({
  db: {
    listing: {
      findMany: (...args: unknown[]) => listingFindManyMock(...args),
      updateMany: (...args: unknown[]) => listingUpdateManyMock(...args),
    },
  },
}));

vi.mock("./matches", () => ({
  FIPE_VEHICLE_CATEGORIES: ["Carros", "Utilitarios", "Motos", "Pesados"],
  notFromSource: { OR: [{ marketValueOrigin: null }] },
  fipePendingListingWhere: { marketValueCheckedAt: null },
  findFipeMatch: (...args: unknown[]) => findFipeMatchMock(...args),
  saveAutoMatch: (...args: unknown[]) => saveAutoMatchMock(...args),
  requeueStaleMatches: (...args: unknown[]) => requeueStaleMatchesMock(...args),
}));

import { MATCHER_VERSION } from "@/domain/listings/fipe-match";
import { cents } from "@/domain/money";

import { chooseForTable, enrichMarketValues, evaluateListing, type PendingListing, saveOutcome } from "./enrich";

const TABLE = { code: "2026-10", month: new Date("2026-10-01T00:00:00Z") };

function makeListing(overrides: Partial<PendingListing> = {}): PendingListing {
  return {
    id: "lst-1",
    title: "FIAT UNO MILLE 1.0 2012",
    brand: "FIAT",
    model: "UNO MILLE 1.0",
    modelYear: 2012,
    fuel: "Flex",
    category: "Carros",
    status: "open",
    endsAt: new Date("2026-10-20T12:00:00Z"),
    firstSeenAt: new Date("2026-10-10T12:00:00Z"),
    ...overrides,
  };
}

function makeCatalog(overrides: Partial<FipeCatalog> = {}): FipeCatalog {
  return {
    tables: vi.fn(async () => [TABLE]),
    brands: vi.fn(async (_table, type) => (type === 1 ? [{ code: "FIAT", label: "FIAT" }] : [])),
    modelsByYear: vi.fn(async (_table, _type, _brand, _year, fuel) =>
      fuel === 5 || fuel === 1 ? [{ code: "001267-0", label: "Uno Mille 1.0 Fire/ F.Flex/ Economy 4p" }] : [],
    ),
    values: vi.fn(async () => new Map([["001267-0", { value: cents(2_400_000), fipeCode: "001267-0" }]])),
    ...overrides,
  };
}

describe("fipe/enrich", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findFipeMatchMock.mockResolvedValue(null);
    requeueStaleMatchesMock.mockResolvedValue(0);
    listingUpdateManyMock.mockResolvedValue({ count: 1 });
    saveAutoMatchMock.mockImplementation(async (_identity, choice) => ({
      id: "match-1",
      origin: "auto",
      matcherVersion: MATCHER_VERSION,
      ...(choice.kind === "none" ? { ...choice, models: [] } : { ...choice, reason: null }),
    }));
  });

  describe("chooseForTable", () => {
    it("casa versão única deduplicando o mesmo código retornado por combustíveis distintos", async () => {
      const catalog = makeCatalog();
      const choice = await chooseForTable(catalog, TABLE, {
        key: "CARROS|FIAT|UNO MILLE 1.0|2012|",
        brand: "FIAT",
        model: "UNO MILLE 1.0",
        modelYear: 2012,
        fuel: null,
        category: "Carros",
      });

      expect(choice).toEqual({
        kind: "version",
        vehicleType: 1,
        brandCode: "FIAT",
        models: [{ code: "001267-0", fuel: 5, label: "Uno Mille 1.0 Fire/ F.Flex/ Economy 4p" }],
      });
    });

    it("casa família quando todas as candidatas têm pontuação empatada abaixo do corte de versão", async () => {
      const catalog = makeCatalog({
        modelsByYear: vi.fn(async (_t, _type, _brand, _year, fuel) =>
          fuel === 1
            ? [
                { code: "001001-1", label: "Uno Vivace 1.0 Evo 2p" },
                { code: "001002-2", label: "Uno Vivace 1.0 Evo 4p" },
              ]
            : [],
        ),
      });

      const choice = await chooseForTable(catalog, TABLE, {
        key: "CARROS|FIAT|UNO VIVACE 1.0|2012|",
        brand: "FIAT",
        model: "UNO VIVACE 1.0",
        modelYear: 2012,
        fuel: "gasolina",
        category: "Carros",
      });

      expect(choice.kind).toBe("family");
      if (choice.kind !== "none") {
        expect(choice.models).toHaveLength(2);
      }
    });

    it("faz fallback de Pesados para utilitário/carro quando marca não existe em caminhões", async () => {
      const catalog = makeCatalog({
        brands: vi.fn(async (_table, type) => (type === 1 ? [{ code: "FIAT", label: "FIAT" }] : [])),
        modelsByYear: vi.fn(async (_table, type, _brand, _year, fuel) =>
          type === 1 && fuel === 1 ? [{ code: "001111-0", label: "Ducato Cargo 2.3 Diesel" }] : [],
        ),
      });

      const choice = await chooseForTable(catalog, TABLE, {
        key: "PESADOS|FIAT|DUCATO CARGO|2015|",
        brand: "FIAT",
        model: "DUCATO CARGO",
        modelYear: 2015,
        fuel: null,
        category: "Pesados",
      });

      expect(choice).toMatchObject({ kind: "version", vehicleType: 1, brandCode: "FIAT" });
    });

    it("diferencia no_brand, out_of_fipe, no_model, year_out_of_range e no_candidates", async () => {
      const catalog = makeCatalog({
        brands: vi.fn(async (_t, type) => (type === 1 ? [{ code: "FIAT", label: "FIAT" }] : [])),
        modelsByYear: vi.fn(async () => []),
      });

      await expect(
        chooseForTable(catalog, TABLE, {
          key: "CARROS|DESCONHECIDA|X|2020|",
          brand: "DESCONHECIDA",
          model: "X",
          modelYear: 2020,
          fuel: null,
          category: "Carros",
        }),
      ).resolves.toEqual({ kind: "none", reason: "no_brand", vehicleType: null, brandCode: null });

      await expect(
        chooseForTable(catalog, TABLE, {
          key: "PESADOS|FACCHINI|SEMI REBOQUE|2020|",
          brand: "FACCHINI",
          model: "SEMI REBOQUE",
          modelYear: 2020,
          fuel: null,
          category: "Pesados",
        }),
      ).resolves.toEqual({ kind: "none", reason: "out_of_fipe", vehicleType: null, brandCode: null });

      await expect(
        chooseForTable(catalog, TABLE, {
          key: "CARROS|FIAT||2020|",
          brand: "FIAT",
          model: null,
          modelYear: 2020,
          fuel: null,
          category: "Carros",
        }),
      ).resolves.toEqual({ kind: "none", reason: "no_model", vehicleType: 1, brandCode: "FIAT" });

      await expect(
        chooseForTable(catalog, TABLE, {
          key: "CARROS|FIAT|UNO|1980|",
          brand: "FIAT",
          model: "UNO",
          modelYear: 1980,
          fuel: null,
          category: "Carros",
        }),
      ).resolves.toEqual({ kind: "none", reason: "year_out_of_range", vehicleType: 1, brandCode: "FIAT" });

      const catalogWithCandidates = makeCatalog({
        modelsByYear: vi.fn(async (_t, _type, _b, _y, fuel) =>
          fuel === 1 ? [{ code: "001267-0", label: "Toro Freedom 1.8" }] : [],
        ),
      });
      await expect(
        chooseForTable(catalogWithCandidates, TABLE, {
          key: "CARROS|FIAT|ONIX|2020|",
          brand: "FIAT",
          model: "ONIX",
          modelYear: 2020,
          fuel: "gasolina",
          category: "Carros",
        }),
      ).resolves.toEqual({ kind: "none", reason: "no_candidates", vehicleType: 1, brandCode: "FIAT" });
    });

    it("mantém year_out_of_range quando Pesados não tem candidatos no tipo primário mas acha no fallback", async () => {
      const catalog = makeCatalog({
        brands: vi.fn(async (_t, type) =>
          type === 3 || type === 1 ? [{ code: "MERCEDES BENZ", label: "MERCEDES-BENZ" }] : [],
        ),
        modelsByYear: vi.fn(async (_t, type, _b, _y, fuel) =>
          type === 1 && fuel === 1 ? [{ code: "021001-1", label: "Classe A 160" }] : [],
        ),
      });

      const choice = await chooseForTable(catalog, TABLE, {
        key: "PESADOS|MERCEDES BENZ|ATRON 2729|1982|",
        brand: "MERCEDES BENZ",
        model: "ATRON 2729",
        modelYear: 1982,
        fuel: "gasolina",
        category: "Pesados",
      });

      expect(choice).toEqual({ kind: "none", reason: "year_out_of_range", vehicleType: 3, brandCode: "MERCEDES BENZ" });
    });
  });

  describe("evaluateListing", () => {
    it("retorna no_type quando não há identidade válida ou tabela anterior", async () => {
      const catalog = makeCatalog();
      const out = await evaluateListing(catalog, [TABLE], makeListing({ category: "Imóveis" }));
      expect(out).toMatchObject({ reason: "no_type", match: null, matchId: null });
    });

    it("reaproveita correlação guardada atual e calcula valor em tabela", async () => {
      findFipeMatchMock.mockResolvedValue({
        id: "stored-match",
        kind: "version",
        reason: null,
        vehicleType: 1,
        brandCode: "FIAT",
        models: [{ code: "001267-0", fuel: 5, label: "Uno Mille 1.0" }],
        origin: "auto",
        matcherVersion: MATCHER_VERSION,
      });
      const catalog = makeCatalog();

      const out = await evaluateListing(catalog, [TABLE], makeListing());
      expect(out).toMatchObject({
        listingId: "lst-1",
        reason: "matched",
        matchId: "stored-match",
        referenceMonth: TABLE.month,
        labels: ["Uno Mille 1.0"],
        match: { origin: "fipe_version", value: 2_400_000, fipeCode: "001267-0" },
      });
      expect(catalog.brands).not.toHaveBeenCalled();
    });

    it("em dryRun não grava correlação nova nem perde o id se já havia match obsoleto", async () => {
      findFipeMatchMock.mockResolvedValue({
        id: "old-match",
        kind: "none",
        reason: "no_candidates",
        vehicleType: 1,
        brandCode: "FIAT",
        models: [],
        origin: "auto",
        matcherVersion: 1,
      });
      const catalog = makeCatalog();

      const out = await evaluateListing(catalog, [TABLE], makeListing(), { dryRun: true });
      expect(saveAutoMatchMock).not.toHaveBeenCalled();
      expect(out).toMatchObject({ reason: "matched", matchId: "old-match" });
    });

    it("identifica no_value quando tabela não tem preço e spread quando família varia demais", async () => {
      const catalogNoVal = makeCatalog({ values: vi.fn(async () => new Map()) });
      const outNoVal = await evaluateListing(catalogNoVal, [TABLE], makeListing());
      expect(outNoVal.reason).toBe("no_value");

      findFipeMatchMock.mockResolvedValue({
        id: "fam-1",
        kind: "family",
        reason: null,
        vehicleType: 1,
        brandCode: "FIAT",
        models: [
          { code: "A", fuel: 1, label: "A" },
          { code: "B", fuel: 1, label: "B" },
        ],
        origin: "auto",
        matcherVersion: MATCHER_VERSION,
      });
      const catalogSpread = makeCatalog({
        values: vi.fn(
          async () =>
            new Map([
              ["A", { value: cents(2_000_000), fipeCode: "A" }],
              ["B", { value: cents(6_000_000), fipeCode: "B" }],
            ]),
        ),
      });
      const outSpread = await evaluateListing(catalogSpread, [TABLE], makeListing());
      expect(outSpread.reason).toBe("spread");
    });
  });

  describe("saveOutcome e enrichMarketValues", () => {
    it("saveOutcome grava match encontrado ou limpa campos quando nulo preservando vínculo", async () => {
      const checkedAt = new Date("2026-10-20T13:00:00Z");
      await saveOutcome(
        "lst-1",
        {
          listingId: "lst-1",
          title: "Uno",
          reason: "no_value",
          match: null,
          labels: [],
          referenceMonth: null,
          matchId: null,
        },
        checkedAt,
      );
      expect(listingUpdateManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ marketValueCents: null, fipeMatchId: null, marketValueCheckedAt: checkedAt }),
        }),
      );

      await saveOutcome(
        "lst-2",
        {
          listingId: "lst-2",
          title: "Uno",
          reason: "matched",
          match: { origin: "fipe_version", value: cents(2_400_000), fipeCode: "001267-0" },
          labels: ["Uno Mille 1.0"],
          referenceMonth: TABLE.month,
          matchId: "match-1",
        },
        checkedAt,
      );
      expect(listingUpdateManyMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            marketValueCents: 2_400_000,
            marketValueOrigin: "fipe_version",
            marketValueFipeCode: "001267-0",
            marketValueRefMonth: TABLE.month,
            fipeMatchId: "match-1",
          }),
        }),
      );
    });

    it("para imediatamente com stoppedBy=no_catalog quando catálogo está vazio", async () => {
      const catalog = makeCatalog({ tables: vi.fn(async () => []) });
      const summary = await enrichMarketValues({
        catalog,
        now: () => new Date(),
        deadline: Date.now() + 10_000,
      });
      expect(summary).toEqual({
        checked: 0,
        matched: { version: 0, family: 0 },
        stoppedBy: { kind: "no_catalog", message: expect.any(String) },
      });
      expect(requeueStaleMatchesMock).not.toHaveBeenCalled();
    });

    it("processa lotes pendentes, contabiliza matches e respeita limite e dryRun", async () => {
      const listing = makeListing();
      listingFindManyMock.mockResolvedValueOnce([listing]).mockResolvedValueOnce([]);
      const samples: string[] = [];
      const catalog = makeCatalog();

      const summary = await enrichMarketValues({
        catalog,
        now: () => new Date("2026-10-20T12:00:00Z"),
        deadline: new Date("2026-10-20T13:00:00Z").getTime(),
        dryRun: true,
        sourceId: "leilo",
        onSample: (sample) => samples.push(sample.listingId),
      });

      expect(requeueStaleMatchesMock).not.toHaveBeenCalled();
      expect(listingUpdateManyMock).not.toHaveBeenCalled();
      expect(summary).toEqual({ checked: 1, matched: { version: 1, family: 0 }, stoppedBy: null });
      expect(samples).toEqual(["lst-1"]);
    });

    it("interrompe com stoppedBy=time ao atingir o deadline", async () => {
      listingFindManyMock.mockResolvedValueOnce([makeListing()]);
      const summary = await enrichMarketValues({
        catalog: makeCatalog(),
        now: () => new Date("2026-10-20T14:00:00Z"),
        deadline: new Date("2026-10-20T13:00:00Z").getTime(),
      });
      expect(summary.stoppedBy).toEqual({ kind: "time", message: "tempo esgotado" });
      expect(summary.checked).toBe(0);
    });
  });
});
