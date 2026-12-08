import { beforeEach, describe, expect, it, vi } from "vitest";

const { listingFindManyMock } = vi.hoisted(() => ({
  listingFindManyMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/server/db", () => ({
  db: {
    listing: {
      findMany: (...args: unknown[]) => listingFindManyMock(...args),
    },
  },
}));

import { findRelistHistories, findRelistHistory, type RelistListingRow, toRelistRecord } from "./relist-history";

const NOW = new Date("2026-10-25T15:00:00Z");

function makeRow(overrides: Partial<RelistListingRow> = {}): RelistListingRow {
  return {
    id: "lst-target",
    sourceId: "leilo",
    externalId: "ext-target",
    url: "https://leilo.com.br/lote/target",
    lotNumber: "015",
    auctionExternalId: "auc-20",
    auctionName: "Leilão 20",
    vehicleKey: "FIAT|UNO",
    modelYear: 2020,
    manufactureYear: 2019,
    damageLevel: "small",
    mileageKm: 50_000,
    municipalityId: 3550308,
    city: "São Paulo",
    state: "SP",
    yardName: "Pátio SP",
    color: "PRATA",
    fuel: "Flex",
    fipeCode: "001267-0",
    marketValueFipeCode: null,
    sellerName: "Banco X",
    status: "open",
    currentBidCents: 2_500_000,
    minimumBidCents: 2_000_000,
    finalBidCents: null,
    bidCount: 2,
    firstSeenAt: new Date("2026-10-20T10:00:00Z"),
    lastSeenAt: new Date("2026-10-25T12:00:00Z"),
    endsAt: new Date("2026-10-26T15:00:00Z"),
    ...overrides,
  };
}

describe("market/relist-history", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listingFindManyMock.mockResolvedValue([]);
  });

  it("toRelistRecord converte centavos e faz fallback de fipeCode para marketValueFipeCode", () => {
    const record = toRelistRecord(
      makeRow({ fipeCode: null, marketValueFipeCode: "001999-9", finalBidCents: 3_100_000 }),
    );
    expect(record.fipeCode).toBe("001999-9");
    expect(record.currentBid).toBe(2_500_000);
    expect(record.minimumBid).toBe(2_000_000);
    expect(record.finalBid).toBe(3_100_000);
  });

  it("findRelistHistories evita ir ao banco quando lista vazia ou nenhum anúncio elegível", async () => {
    await expect(findRelistHistories([], NOW)).resolves.toEqual(new Map());
    await expect(findRelistHistories([makeRow({ mileageKm: null })], NOW)).resolves.toEqual(new Map());
    expect(listingFindManyMock).not.toHaveBeenCalled();
  });

  it("mescla apenas janelas de km sobrepostas no mesmo bucket e mantém separadas as disjuntas", async () => {
    const a = makeRow({ id: "t-1", externalId: "e-1", mileageKm: 50_000 });
    const b = makeRow({ id: "t-2", externalId: "e-2", mileageKm: 50_080 });
    const c = makeRow({ id: "t-3", externalId: "e-3", mileageKm: 70_000 });

    await findRelistHistories([a, b, c], NOW);
    expect(listingFindManyMock).toHaveBeenCalledTimes(1);
    const call = listingFindManyMock.mock.calls[0]?.[0] as {
      where: { OR: Array<{ mileageKm: { gte: number; lte: number } }> };
    };
    expect(call.where.OR).toHaveLength(2);
    expect(call.where.OR[0]?.mileageKm).toEqual({ gte: 49_950, lte: 50_130 });
    expect(call.where.OR[1]?.mileageKm).toEqual({ gte: 69_950, lte: 70_050 });
  });

  it("retorna histórico ordenado de reaparições compatíveis e ignora alvos sem match", async () => {
    const target = makeRow({ id: "t-1", externalId: "ext-cur" });
    const unmatched = makeRow({ id: "t-2", externalId: "ext-other", vehicleKey: "VW|GOL" });

    const prevRecent = makeRow({
      id: "cand-2",
      externalId: "ext-2",
      auctionExternalId: "auc-15",
      auctionName: "Leilão 15",
      status: "unsold",
      currentBidCents: 2_200_000,
      endsAt: new Date("2026-10-10T15:00:00Z"),
      firstSeenAt: new Date("2026-10-05T10:00:00Z"),
      lastSeenAt: new Date("2026-10-10T15:00:00Z"),
    });
    const prevOlder = makeRow({
      id: "cand-1",
      externalId: "ext-1",
      auctionExternalId: "auc-10",
      auctionName: "Leilão 10",
      status: "withdrawn",
      endsAt: new Date("2026-09-25T15:00:00Z"),
      firstSeenAt: new Date("2026-09-18T10:00:00Z"),
      lastSeenAt: new Date("2026-09-20T15:00:00Z"),
    });

    listingFindManyMock.mockResolvedValue([prevOlder, prevRecent]);

    const result = await findRelistHistories([target, unmatched], NOW);
    expect(result.has("t-2")).toBe(false);
    const history = result.get("t-1");
    expect(history).toBeDefined();
    expect(history?.count).toBe(2);
    expect(history?.latest.listingId).toBe("cand-2");
    expect(history?.latest.outcomeKind).toBe("unsold_with_bid");
    expect(history?.appearances.map((item) => item.listingId)).toEqual(["cand-2", "cand-1"]);
  });

  it("findRelistHistory retorna null para linha nula ou inelegível e resolve histórico único", async () => {
    await expect(findRelistHistory(null, NOW)).resolves.toBeNull();
    await expect(findRelistHistory(makeRow({ modelYear: null }), NOW)).resolves.toBeNull();
    expect(listingFindManyMock).not.toHaveBeenCalled();

    const prev = makeRow({
      id: "cand-single",
      externalId: "ext-single",
      auctionExternalId: "auc-10",
      status: "conditional",
      endsAt: new Date("2026-10-01T15:00:00Z"),
      lastSeenAt: new Date("2026-10-01T15:00:00Z"),
    });
    listingFindManyMock.mockResolvedValue([prev]);

    const single = await findRelistHistory(makeRow({ id: "t-single", externalId: "ext-ts" }), NOW);
    expect(single?.latest.listingId).toBe("cand-single");
    expect(single?.latest.outcomeKind).toBe("conditional_denied");
  });
});
