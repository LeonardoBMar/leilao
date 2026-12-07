import "server-only";

import { type Cents, cents } from "@/domain/money";
import {
  calculateRealizedPnl,
  type ExpenseCategory,
  plannedBreakdownFromFixedAnalysis,
} from "@/domain/post-auction/pnl";
import {
  type CostCalibrationLotInput,
  type CostCalibrationSummary,
  summarizeCostCalibration,
} from "@/domain/research/cost-calibration";
import { getUserPreferences } from "@/features/preferences/queries";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";

import { type AnalysisRow, analysisSelect, idRowsSchema, toAppCalendarDate, toDomainInputs } from "./shared";

type CalibrationResultRow = {
  lotId: string;
  personalOutcome: string;
  analysisTiming: string | null;
  finalBidCents: number | null;
  eventAt: Date | null;
  recordedAt: Date;
  analysis: AnalysisRow | null;
  lot: {
    brand: string;
    model: string;
    modelYear: number;
    postAuction: {
      status: string;
      listedAt: Date | null;
      soldAt: Date | null;
      salePriceCents: number | null;
    } | null;
    expenses: Array<{ category: ExpenseCategory; amountCents: number }>;
  };
};

function sumExpensesByCategory(
  expenses: readonly { category: ExpenseCategory; amount: Cents }[],
): Record<ExpenseCategory, Cents> {
  const totals: Record<ExpenseCategory, Cents> = {
    auction_commission: cents(0),
    auction_fees: cents(0),
    debts: cents(0),
    transport: cents(0),
    documentation: cents(0),
    repair: cents(0),
    tires: cents(0),
    service: cents(0),
    selling: cents(0),
    tax: cents(0),
    other: cents(0),
  };
  for (const expense of expenses) {
    totals[expense.category] = cents(totals[expense.category] + expense.amount);
  }
  return totals;
}

function toCalibrationLot(result: CalibrationResultRow, today: Date): CostCalibrationLotInput | null {
  const postAuction = result.lot.postAuction;
  const analysis = result.analysis;
  if (result.personalOutcome !== "won" || result.analysisTiming !== "prior" || result.finalBidCents === null) {
    return null;
  }
  if (postAuction?.status !== "sold" || postAuction.salePriceCents === null || postAuction.salePriceCents <= 0) {
    return null;
  }
  if (analysis?.status !== "fixed" || analysis.formulaVersion === null) return null;

  const finalBid = cents(result.finalBidCents);
  const actualSalePrice = cents(postAuction.salePriceCents);
  const planned = plannedBreakdownFromFixedAnalysis(toDomainInputs(analysis), analysis.formulaVersion, finalBid);
  if (!planned) return null;

  const expenses = result.lot.expenses.map((expense) => ({
    category: expense.category,
    amount: cents(expense.amountCents),
  }));
  const pnl = calculateRealizedPnl({
    finalBid,
    expenses,
    salePrice: actualSalePrice,
    planned,
    acquiredAt: toAppCalendarDate(result.eventAt ?? result.recordedAt),
    listedAt: postAuction.listedAt,
    soldAt: postAuction.soldAt,
    now: today,
  });

  if (pnl.plannedTotalWithoutReserve === null || pnl.expectedProfitAtBid === null || pnl.realizedProfit === null) {
    return null;
  }

  return {
    lotId: result.lotId,
    label: `${result.lot.brand} ${result.lot.model} ${result.lot.modelYear}`,
    soldAt: postAuction.soldAt,
    expectedSalePrice: planned.expectedSalePrice,
    actualSalePrice,
    plannedTotalWithoutReserve: pnl.plannedTotalWithoutReserve,
    actualTotalInvested: pnl.totalInvested,
    expectedProfitAtBid: pnl.expectedProfitAtBid,
    realizedProfit: pnl.realizedProfit,
    holdDays: pnl.holdDays,
    plannedByCategory: planned.byCategory,
    actualByCategory: sumExpensesByCategory(expenses),
  };
}

/**
 * Calibração 2.0 (D-97): cruza lotes vendidos no pós-arremate (`status = "sold"`) com análises fixadas
 * pré-leilão (`analysisTiming = "prior"`) para medir viés de custos por categoria e preço de revenda.
 */
export async function getCostCalibration(): Promise<{
  summary: CostCalibrationSummary;
  lots: CostCalibrationLotInput[];
}> {
  const user = await requireUser();
  const [rawEligibleRows, preferences] = await Promise.all([
    db.$queryRaw`
      SELECT cr.id FROM (
        SELECT DISTINCT ON (lot_id) id, lot_id, personal_outcome, analysis_timing, final_bid_cents, analysis_id
        FROM results
        WHERE owner_id = ${user.id}::uuid
        ORDER BY lot_id ASC, revision DESC
      ) cr
      INNER JOIN lot_post_auctions lpa ON lpa.lot_id = cr.lot_id AND lpa.owner_id = ${user.id}::uuid
      WHERE cr.personal_outcome = 'won'
        AND cr.analysis_timing = 'prior'
        AND cr.final_bid_cents IS NOT NULL
        AND cr.analysis_id IS NOT NULL
        AND lpa.status = 'sold'
        AND lpa.sale_price_cents > 0
    `,
    getUserPreferences(),
  ]);
  const eligibleRows = idRowsSchema.parse(rawEligibleRows);

  if (eligibleRows.length === 0) {
    return { summary: summarizeCostCalibration([], preferences.costOverrides), lots: [] };
  }

  const currentResults = await db.result.findMany({
    where: { ownerId: user.id, id: { in: eligibleRows.map((row) => row.id) } },
    orderBy: { lotId: "asc" },
    select: {
      lotId: true,
      personalOutcome: true,
      analysisTiming: true,
      finalBidCents: true,
      eventAt: true,
      recordedAt: true,
      analysis: { select: analysisSelect },
      lot: {
        select: {
          brand: true,
          model: true,
          modelYear: true,
          postAuction: { select: { status: true, listedAt: true, soldAt: true, salePriceCents: true } },
          expenses: { select: { category: true, amountCents: true } },
        },
      },
    },
  });

  const today = toAppCalendarDate(new Date());
  const lots = currentResults
    .map((result) => toCalibrationLot(result, today))
    .filter((entry): entry is CostCalibrationLotInput => entry !== null);

  return {
    summary: summarizeCostCalibration(lots, preferences.costOverrides),
    lots,
  };
}
