import "server-only";

import type { DamageLevel } from "@/domain/listings/condition";
import {
  type EstimateIndex,
  estimatePrice,
  type LimitFit,
  limitFit,
  type PriceEstimate,
} from "@/domain/listings/estimates";
import type { VehicleOrigin } from "@/domain/listings/origin";
import { type Cents, cents } from "@/domain/money";
import type { Prisma } from "@/generated/prisma/client";

import type { LotLimit, LotListItem } from "../types";

export function toCents(value: number | null): Cents | null {
  return value === null ? null : cents(value);
}

export const listSelect = {
  id: true,
  lotNumber: true,
  brand: true,
  model: true,
  vehicleVersion: true,
  modelYear: true,
  isFollowed: true,
  currentBidCents: true,
  currentBidObservedAt: true,
  archivedAt: true,
  auction: { select: { id: true, name: true, startsAt: true, archivedAt: true } },
  // No máximo 1 rascunho por lote, sempre na maior versão (RF-05); as 2 mais recentes cobrem rascunho + última fixada.
  analyses: {
    orderBy: { version: "desc" },
    take: 2,
    select: { id: true, status: true, isViable: true, maxBidCents: true, version: true, fixedAt: true },
  },
  _count: { select: { results: true } },
} satisfies Prisma.LotSelect;

export type ListRow = Prisma.LotGetPayload<{ select: typeof listSelect }>;

export const listingEstimateSelect = {
  status: true,
  url: true,
  endsAt: true,
  mileageKm: true,
  category: true,
  damageLevel: true,
  fipeCode: true,
  marketValueFipeCode: true,
  vehicleOrigin: true,
  marketValueCents: true,
} satisfies Prisma.ListingSelect;

type FixedAnalysisSummary = {
  isViable: boolean | null;
  maxBidCents: number | null;
  version: number;
  fixedAt: Date | null;
};

export function lotLimitOf(analysis: FixedAnalysisSummary | undefined): LotLimit | null {
  if (!analysis || analysis.isViable === null || !analysis.fixedAt) return null;
  return {
    isViable: analysis.isViable,
    maxBid: toCents(analysis.maxBidCents),
    version: analysis.version,
    fixedAt: analysis.fixedAt,
  };
}

export function toListItem(row: ListRow): LotListItem {
  const latestFixed = row.analyses.find((analysis) => analysis.status === "fixed");
  const openDraft = row.analyses.find((analysis) => analysis.status === "draft");
  return {
    id: row.id,
    lotNumber: row.lotNumber,
    brand: row.brand,
    model: row.model,
    vehicleVersion: row.vehicleVersion,
    modelYear: row.modelYear,
    isFollowed: row.isFollowed,
    currentBid: toCents(row.currentBidCents),
    currentBidObservedAt: row.currentBidObservedAt,
    archivedAt: row.archivedAt,
    auction: row.auction,
    limit: lotLimitOf(latestFixed),
    openDraftId: openDraft?.id ?? null,
    hasResult: row._count.results > 0,
  };
}

export function isListingOpen(isOpen: boolean, endsAt: Date | null, now: Date): boolean {
  return isOpen && (endsAt === null || endsAt > now);
}

type LotEstimateInput = {
  brand: string;
  model: string;
  modelYear: number;
  mileageKm: number | null;
  category: string | null;
  damageLevel: DamageLevel | null;
  fipeCode: string | null;
  origin: VehicleOrigin | null;
  marketValue: Cents | null;
};

export function estimatePriceForLot(target: LotEstimateInput, index: EstimateIndex): PriceEstimate {
  return estimatePrice(target, index);
}

export function limitFitOf(price: PriceEstimate | null, limit: LotLimit | null): LimitFit | null {
  if (price === null) return null;
  const maxBid = limit?.isViable ? limit.maxBid : null;
  return limitFit(price, maxBid);
}
