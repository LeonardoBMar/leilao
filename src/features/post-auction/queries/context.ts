import "server-only";

import { cents } from "@/domain/money";
import { calculateRealizedPnl, isPaymentOverdue, plannedBreakdownFromFixedAnalysis } from "@/domain/post-auction/pnl";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";

import type { LotPostAuctionContext, LotPostAuctionRecord } from "../types";
import { analysisSelect, DEFAULT_RECORD, money, toAppCalendarDate, toDomainInputs } from "./shared";

function toRecord(
  row: {
    status: LotPostAuctionRecord["status"];
    paymentDueAt: Date | null;
    paidAt: Date | null;
    pickedUpAt: Date | null;
    docReceivedAt: Date | null;
    listedAt: Date | null;
    soldAt: Date | null;
    salePriceCents: number | null;
    privatePlate: string | null;
    notes: string | null;
    updatedAt: Date;
  } | null,
): LotPostAuctionRecord {
  if (!row) return DEFAULT_RECORD;
  return {
    status: row.status,
    paymentDueAt: row.paymentDueAt,
    paidAt: row.paidAt,
    pickedUpAt: row.pickedUpAt,
    docReceivedAt: row.docReceivedAt,
    listedAt: row.listedAt,
    soldAt: row.soldAt,
    salePrice: money(row.salePriceCents),
    privatePlate: row.privatePlate,
    notes: row.notes,
    updatedAt: row.updatedAt,
  };
}

/**
 * Contexto pós-arremate de um lote (D-96). Devolve `null` se o lote não existir, for de outro dono
 * ou não tiver revisão vigente com `personalOutcome = "won"` e preço final.
 */
export async function getLotPostAuctionContext(lotId: string): Promise<LotPostAuctionContext | null> {
  const user = await requireUser();
  const lot = await db.lot.findFirst({
    where: { id: lotId, ownerId: user.id },
    select: {
      id: true,
      results: {
        orderBy: { revision: "desc" },
        take: 1,
        select: {
          outcome: true,
          personalOutcome: true,
          finalBidCents: true,
          eventAt: true,
          recordedAt: true,
          analysis: { select: analysisSelect },
        },
      },
      postAuction: {
        select: {
          status: true,
          paymentDueAt: true,
          paidAt: true,
          pickedUpAt: true,
          docReceivedAt: true,
          listedAt: true,
          soldAt: true,
          salePriceCents: true,
          privatePlate: true,
          notes: true,
          updatedAt: true,
        },
      },
      expenses: {
        orderBy: [{ incurredAt: "desc" }, { createdAt: "desc" }],
        select: { id: true, category: true, description: true, amountCents: true, incurredAt: true },
      },
    },
  });

  if (!lot) return null;
  const currentResult = lot.results[0];
  if (!currentResult || currentResult.personalOutcome !== "won" || currentResult.finalBidCents === null) {
    return null;
  }

  const finalBid = cents(currentResult.finalBidCents);
  const acquiredAt = currentResult.eventAt ?? currentResult.recordedAt;
  const record = toRecord(lot.postAuction);
  const expenses = lot.expenses.map((expense) => ({
    id: expense.id,
    category: expense.category,
    description: expense.description,
    amount: cents(expense.amountCents),
    incurredAt: expense.incurredAt,
  }));

  const rawAnalysis = currentResult.analysis;
  const fixedAnalysis = rawAnalysis?.status === "fixed" && rawAnalysis.formulaVersion !== null ? rawAnalysis : null;
  const planned =
    fixedAnalysis === null
      ? null
      : plannedBreakdownFromFixedAnalysis(toDomainInputs(fixedAnalysis), fixedAnalysis.formulaVersion ?? 1, finalBid);

  const today = toAppCalendarDate(new Date());
  const isSold = record.status === "sold";
  const pnl = calculateRealizedPnl({
    finalBid,
    expenses: expenses.map(({ category, amount }) => ({ category, amount })),
    salePrice: isSold ? record.salePrice : null,
    planned,
    acquiredAt: toAppCalendarDate(acquiredAt),
    listedAt: record.listedAt,
    soldAt: isSold ? record.soldAt : null,
    now: today,
  });

  return {
    lotId: lot.id,
    finalBid,
    acquiredAt,
    analysisId: fixedAnalysis?.id ?? null,
    analysisVersion: fixedAnalysis?.version ?? null,
    record,
    expenses,
    pnl,
    isPaymentOverdue: isPaymentOverdue(record.paymentDueAt, record.paidAt, today),
  };
}
