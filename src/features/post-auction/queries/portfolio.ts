import "server-only";

import { cents } from "@/domain/money";
import {
  calculateRealizedPnl,
  isPaymentOverdue,
  type PortfolioLotInput,
  summarizePortfolio,
} from "@/domain/post-auction/pnl";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";

import type { PortfolioLotItem, PortfolioOverview } from "../types";
import { idRowsSchema, money, toAppCalendarDate } from "./shared";

function comparePortfolioItems(a: PortfolioLotItem, b: PortfolioLotItem): number {
  const aSold = a.status === "sold" ? 1 : 0;
  const bSold = b.status === "sold" ? 1 : 0;
  if (aSold !== bSold) return aSold - bSold;
  if (a.isPaymentOverdue !== b.isPaymentOverdue) return a.isPaymentOverdue ? -1 : 1;
  const aTime = (a.soldAt ?? a.acquiredAt)?.getTime() ?? 0;
  const bTime = (b.soldAt ?? b.acquiredAt)?.getTime() ?? 0;
  return bTime - aTime;
}

/** Carteira consolidada de todos os lotes arrematados pelo usuário (aba Carteira em Minhas análises, D-96). */
export async function getPortfolioOverview(): Promise<PortfolioOverview> {
  const user = await requireUser();
  const wonRows = idRowsSchema.parse(
    await db.$queryRaw`
      SELECT id FROM (
        SELECT DISTINCT ON (lot_id) id, personal_outcome, final_bid_cents
        FROM results
        WHERE owner_id = ${user.id}::uuid
        ORDER BY lot_id ASC, revision DESC
      ) current_results
      WHERE personal_outcome = 'won' AND final_bid_cents IS NOT NULL
    `,
  );
  const today = toAppCalendarDate(new Date());
  if (wonRows.length === 0) {
    return { summary: summarizePortfolio([], today), items: [] };
  }

  const currentResults = await db.result.findMany({
    where: { ownerId: user.id, id: { in: wonRows.map((row) => row.id) } },
    orderBy: { lotId: "asc" },
    select: {
      lotId: true,
      personalOutcome: true,
      finalBidCents: true,
      eventAt: true,
      recordedAt: true,
      lot: {
        select: {
          lotNumber: true,
          brand: true,
          model: true,
          modelYear: true,
          auction: { select: { name: true } },
          postAuction: {
            select: {
              status: true,
              paymentDueAt: true,
              paidAt: true,
              listedAt: true,
              soldAt: true,
              salePriceCents: true,
            },
          },
          expenses: { select: { category: true, amountCents: true } },
        },
      },
    },
  });

  const wonEntries: Array<{ item: PortfolioLotItem; summaryInput: PortfolioLotInput }> = [];
  for (const result of currentResults) {
    if (result.personalOutcome !== "won" || result.finalBidCents === null) continue;
    const finalBid = cents(result.finalBidCents);
    const acquiredAt = result.eventAt ?? result.recordedAt;
    const postAuction = result.lot.postAuction;
    const status = postAuction?.status ?? "acquired";
    const isSold = status === "sold";
    const paymentDueAt = postAuction?.paymentDueAt ?? null;
    const paidAt = postAuction?.paidAt ?? null;
    const listedAt = postAuction?.listedAt ?? null;
    const soldAt = isSold ? (postAuction?.soldAt ?? null) : null;
    const salePrice = isSold ? money(postAuction?.salePriceCents ?? null) : null;

    const pnl = calculateRealizedPnl({
      finalBid,
      expenses: result.lot.expenses.map((expense) => ({
        category: expense.category,
        amount: cents(expense.amountCents),
      })),
      salePrice,
      planned: null,
      acquiredAt: toAppCalendarDate(acquiredAt),
      listedAt,
      soldAt,
      now: today,
    });

    wonEntries.push({
      summaryInput: { status, paymentDueAt, paidAt, salePrice, pnl },
      item: {
        lotId: result.lotId,
        lotNumber: result.lot.lotNumber,
        title: `${result.lot.brand} ${result.lot.model} ${result.lot.modelYear}`,
        auctionName: result.lot.auction.name,
        status,
        acquiredAt,
        paymentDueAt,
        paidAt,
        soldAt,
        isPaymentOverdue: isPaymentOverdue(paymentDueAt, paidAt, today),
        finalBid,
        totalExpenses: pnl.totalExpenses,
        totalInvested: pnl.totalInvested,
        salePrice,
        realizedProfit: pnl.realizedProfit,
        realizedRoiRatio: pnl.realizedRoiRatio,
        holdDays: pnl.holdDays,
      },
    });
  }

  return {
    summary: summarizePortfolio(
      wonEntries.map((entry) => entry.summaryInput),
      today,
    ),
    items: wonEntries.map((entry) => entry.item).toSorted(comparePortfolioItems),
  };
}
