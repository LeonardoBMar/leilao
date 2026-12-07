import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { cents } from "@/domain/money";

import type { LotFilters } from "./schemas";

const { currentUserId } = vi.hoisted(() => ({ currentUserId: { value: "" } }));

vi.mock("@/server/auth", () => ({
  requireUser: async () => ({ id: currentUserId.value, email: "int-lots@example.com" }),
}));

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

/**
 * Testes de integração das leituras da DAL de lotes (`npm run test:int`, requer `DB_INT_TESTS=1`).
 * Cria apenas registros removíveis (leilão, lotes, rascunho/edital) e limpa tudo no `finally`,
 * validando paginação, filtros, comparador e isolamento estrito por `ownerId`.
 */
describe.skipIf(process.env.DB_INT_TESTS !== "1")("DAL lots/queries: leitura e isolamento por dono", () => {
  const ownerA = crypto.randomUUID();
  const ownerB = crypto.randomUUID();

  beforeEach(() => {
    if (!process.env.DATABASE_URL) process.loadEnvFile(".env.local");
    currentUserId.value = ownerA;
  });

  afterAll(async () => {
    const { disconnectDb } = await import("@/server/disconnect");
    await disconnectDb();
  });

  it("executa listLots, listLotsByAuction, followed, getLot e compare com isolamento por ownerId", async () => {
    const auctionsMut = await import("@/features/auctions/mutations");
    const lotsMut = await import("./mutations");
    const lotsQuery = await import("./queries");

    const { id: auctionId } = await auctionsMut.createAuction({
      name: "Leilão Integração Queries",
      auctioneer: "Leiloeiro Teste",
      origin: "detran",
      status: "scheduled",
      startsAt: new Date("2026-12-15T14:00:00Z"),
    });

    const createdLotIds: string[] = [];
    try {
      const lot1 = await lotsMut.createLot(auctionId, {
        lotNumber: "Q-001",
        brand: "VW",
        model: "GOL",
        modelYear: 2021,
        isFollowed: true,
        startingBid: cents(1_500_000),
      });
      const lot2 = await lotsMut.createLot(auctionId, {
        lotNumber: "Q-002",
        brand: "FIAT",
        model: "ARGO",
        modelYear: 2022,
        isFollowed: false,
        startingBid: cents(2_000_000),
      });
      expect(lot1.ok && lot2.ok).toBe(true);
      if (!lot1.ok || !lot2.ok) return;
      createdLotIds.push(lot1.value.id, lot2.value.id);

      await lotsMut.saveLotNoticeAudit(lot1.value.id, {
        auditedAt: "2026-11-01T12:00:00.000Z",
        sourceLabel: "edital.pdf",
        result: {
          findings: [{ id: "f1", category: "debts", severity: "critical", title: "IPVA", summary: "s", excerpt: "e" }],
          extractedFees: {
            commissionRateBps: null,
            adminFeesCents: null,
            debtsCapCents: null,
            dailyStorageCents: null,
            paymentDeadlineHours: null,
            documentDeadlineDays: null,
          },
          counts: { critical: 1, warning: 0, info: 0 },
          textLength: 500,
        },
      });

      // Leituras como ownerA
      expect(await lotsQuery.hasOwnedLot(lot1.value.id)).toBe(true);

      const page = await lotsQuery.listLots(BASE_FILTERS, { auctionId });
      expect(page.total).toBe(2);
      expect(page.items.map((item) => item.lotNumber)).toEqual(["Q-001", "Q-002"]);

      const followedOnlyPage = await lotsQuery.listLots({ ...BASE_FILTERS, followedOnly: true }, { auctionId });
      expect(followedOnlyPage.total).toBe(1);
      expect(followedOnlyPage.items[0]?.id).toBe(lot1.value.id);

      const grouped = await lotsQuery.listLotsByAuction({ ...BASE_FILTERS, search: "Q-001" });
      expect(grouped.groups.some((group) => group.auction.id === auctionId && group.lots.length === 1)).toBe(true);

      const followedBase = await lotsQuery.getFollowedLotsBase();
      expect(followedBase.map((item) => item.id)).toContain(lot1.value.id);

      const overview = await lotsQuery.getFollowedLotsOverview();
      expect(overview.items.map((item) => item.id)).toContain(lot1.value.id);

      const detail = await lotsQuery.getLot(lot1.value.id);
      expect(detail?.noticeAudit?.result.counts.critical).toBe(1);

      const comparison = await lotsQuery.getLotsForComparison([lot2.value.id, lot1.value.id, lot2.value.id]);
      expect(comparison.items.map((item) => item.id)).toEqual([lot2.value.id, lot1.value.id]);
      expect(comparison.items[1]?.noticeCriticalCount).toBe(1);

      // Isolamento estrito para ownerB
      currentUserId.value = ownerB;
      expect(await lotsQuery.hasOwnedLot(lot1.value.id)).toBe(false);
      expect(await lotsQuery.getLot(lot1.value.id)).toBeNull();
      expect(await lotsQuery.listLots(BASE_FILTERS, { auctionId })).toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 25,
      });
      expect(await lotsQuery.listLotsByAuction(BASE_FILTERS)).toEqual({
        groups: [],
        total: 0,
        page: 1,
        pageSize: 10,
      });
      expect(await lotsQuery.getFollowedLotsBase()).toEqual([]);
      expect((await lotsQuery.getFollowedLotsOverview()).items).toEqual([]);
      expect((await lotsQuery.getLotsForComparison([lot1.value.id, lot2.value.id])).items).toEqual([]);
    } finally {
      currentUserId.value = ownerA;
      for (const id of createdLotIds) {
        await lotsMut.deleteLot(id);
      }
      await auctionsMut.deleteAuction(auctionId);
    }
  }, 30_000);
});
