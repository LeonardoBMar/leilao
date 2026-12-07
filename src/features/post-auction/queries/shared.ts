import "server-only";

import { z } from "zod";

import type { AnalysisInputs } from "@/domain/finance/calculator";
import { bps, type Cents, cents } from "@/domain/money";
import type { Prisma } from "@/generated/prisma/client";
import { calendarDateToUtc, toZonedDateInput } from "@/lib/dates";

import type { LotPostAuctionRecord } from "../types";

export const money = (value: number | null): Cents | null => (value === null ? null : cents(value));

/** Normaliza um instante UTC (`TIMESTAMPTZ`) para a data de calendário no fuso do app (meia-noite UTC). */
export const toAppCalendarDate = (instant: Date): Date => calendarDateToUtc(toZonedDateInput(instant)) ?? instant;

export const analysisSelect = {
  id: true,
  version: true,
  status: true,
  formulaVersion: true,
  marketValueCents: true,
  repairCostCents: true,
  documentationCostCents: true,
  transportCostCents: true,
  tiresCostCents: true,
  serviceCostCents: true,
  otherFeesCents: true,
  debtsCostCents: true,
  sellingCostCents: true,
  taxCostCents: true,
  commissionMode: true,
  commissionFixedCents: true,
  commissionRateBps: true,
  riskReserveCents: true,
  desiredMarginCents: true,
  riskReserveBps: true,
  desiredMarginBps: true,
} satisfies Prisma.AnalysisSelect;

export type AnalysisRow = Prisma.AnalysisGetPayload<{ select: typeof analysisSelect }>;

export function toDomainInputs(row: AnalysisRow): AnalysisInputs {
  return {
    marketValue: money(row.marketValueCents),
    repairCost: money(row.repairCostCents),
    documentationCost: money(row.documentationCostCents),
    transportCost: money(row.transportCostCents),
    tiresCost: money(row.tiresCostCents),
    serviceCost: money(row.serviceCostCents),
    otherFees: money(row.otherFeesCents),
    debtsCost: money(row.debtsCostCents),
    sellingCost: money(row.sellingCostCents),
    taxCost: money(row.taxCostCents),
    commissionMode: row.commissionMode,
    commissionFixed: money(row.commissionFixedCents),
    commissionRateBps: row.commissionRateBps === null ? null : bps(row.commissionRateBps),
    riskReserve: money(row.riskReserveCents),
    riskReserveRateBps: row.riskReserveBps === null ? null : bps(row.riskReserveBps),
    desiredMargin: money(row.desiredMarginCents),
    desiredMarginRateBps: row.desiredMarginBps === null ? null : bps(row.desiredMarginBps),
  };
}

export const DEFAULT_RECORD: LotPostAuctionRecord = {
  status: "acquired",
  paymentDueAt: null,
  paidAt: null,
  pickedUpAt: null,
  docReceivedAt: null,
  listedAt: null,
  soldAt: null,
  salePrice: null,
  privatePlate: null,
  notes: null,
  updatedAt: null,
};

export const idRowsSchema = z.array(z.object({ id: z.uuid() }));
