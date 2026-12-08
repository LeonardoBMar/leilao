import "server-only";

import { parseDiligenceChecklist } from "@/domain/lots/diligence";
import type { Prisma } from "@/generated/prisma/client";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";
import { getRecentEstimateIndex } from "@/server/market/sold-sales";

import { uniqueCompareLotIds } from "../schemas";
import { parseStoredNoticeAudit } from "../stored-notice-audit";
import type { ComparableLotItem } from "../types";
import { estimatePriceForLot, isListingOpen, listingEstimateSelect, toCents } from "./shared";

const compareLotSelect = {
  id: true,
  lotNumber: true,
  brand: true,
  model: true,
  vehicleVersion: true,
  modelYear: true,
  manufactureYear: true,
  mileageKm: true,
  isFollowed: true,
  lotUrl: true,
  startingBidCents: true,
  currentBidCents: true,
  currentBidObservedAt: true,
  diligenceChecklist: true,
  noticeAudit: true,
  auction: { select: { id: true, name: true, auctioneer: true, startsAt: true } },
  analyses: {
    orderBy: { version: "desc" },
    take: 2,
    select: {
      id: true,
      status: true,
      version: true,
      fixedAt: true,
      isViable: true,
      maxBidCents: true,
      totalAtMaxBidCents: true,
      marginAtMaxBidCents: true,
      expectedHoldDays: true,
      marketValueCents: true,
      fipeValueCents: true,
    },
  },
  listing: {
    select: {
      ...listingEstimateSelect,
      conditionFlags: true,
      inspectionResult: true,
      marketValueOrigin: true,
      marketValueRefMonth: true,
      source: { select: { name: true } },
    },
  },
  _count: { select: { results: true } },
} satisfies Prisma.LotSelect;

type CompareLotRow = Prisma.LotGetPayload<{ select: typeof compareLotSelect }>;
type EstimateIndex = Awaited<ReturnType<typeof getRecentEstimateIndex>>;

/**
 * Lotes para o comparador lado a lado (`/minhas-analises/comparar`, D-103).
 * Autentica o dono, preserva a ordem pedida até `MAX_COMPARE_LOTS` e omite silenciosamente IDs inexistentes ou alheios.
 */
export async function getLotsForComparison(
  lotIds: readonly string[],
): Promise<{ items: ComparableLotItem[]; now: Date }> {
  const user = await requireUser();
  const uniqueIds = uniqueCompareLotIds(lotIds);

  const now = new Date();
  if (uniqueIds.length === 0) return { items: [], now };

  const [rows, estimateIndex] = await Promise.all([
    db.lot.findMany({
      where: { id: { in: uniqueIds }, ownerId: user.id },
      select: compareLotSelect,
    }),
    getRecentEstimateIndex(),
  ]);

  const byId = new Map(rows.map((row) => [row.id, row]));
  const items = uniqueIds.flatMap((id) => {
    const row = byId.get(id);
    return row ? [mapComparableLot(row, estimateIndex, now)] : [];
  });

  return { items, now };
}

function mapComparableLot(row: CompareLotRow, estimateIndex: EstimateIndex, now: Date): ComparableLotItem {
  const latestFixed = row.analyses.find((analysis) => analysis.status === "fixed");
  const openDraft = row.analyses.find((analysis) => analysis.status === "draft");
  const hasResult = row._count.results > 0;
  const { listing } = row;
  const listingMarketValue = toCents(listing?.marketValueCents ?? null);
  const fixedFipeValue = toCents(latestFixed?.fipeValueCents ?? null);

  return {
    id: row.id,
    lotNumber: row.lotNumber,
    brand: row.brand,
    model: row.model,
    vehicleVersion: row.vehicleVersion,
    modelYear: row.modelYear,
    manufactureYear: row.manufactureYear,
    mileageKm: row.mileageKm ?? listing?.mileageKm ?? null,
    isFollowed: row.isFollowed,
    lotUrl: row.lotUrl,
    auction: row.auction,
    currentBid: toCents(row.currentBidCents),
    currentBidObservedAt: row.currentBidObservedAt,
    startingBid: toCents(row.startingBidCents),
    fixedAnalysis: mapFixedAnalysis(latestFixed),
    openDraftId: openDraft?.id ?? null,
    hasResult,
    diligence: parseDiligenceChecklist(row.diligenceChecklist),
    noticeCriticalCount: parseStoredNoticeAudit(row.noticeAudit)?.result.counts.critical ?? 0,
    listing: mapComparableListing(listing, listingMarketValue),
    price: estimatePriceForComparableLot(row, hasResult, listingMarketValue ?? fixedFipeValue, estimateIndex, now),
  };
}

function estimatePriceForComparableLot(
  row: CompareLotRow,
  hasResult: boolean,
  marketValue: ReturnType<typeof toCents>,
  estimateIndex: EstimateIndex,
  now: Date,
) {
  const { listing } = row;
  if (hasResult) return null;
  if (listing !== null && !isListingOpen(listing.status === "open", listing.endsAt, now)) return null;

  return estimatePriceForLot(
    {
      brand: row.brand,
      model: row.model,
      modelYear: row.modelYear,
      mileageKm: row.mileageKm ?? listing?.mileageKm ?? null,
      category: listing?.category ?? null,
      damageLevel: listing?.damageLevel ?? null,
      fipeCode: listing?.fipeCode ?? listing?.marketValueFipeCode ?? null,
      origin: listing?.vehicleOrigin ?? null,
      marketValue,
    },
    estimateIndex,
  );
}

function mapFixedAnalysis(
  latestFixed: CompareLotRow["analyses"][number] | undefined,
): ComparableLotItem["fixedAnalysis"] {
  if (!latestFixed || latestFixed.isViable === null || latestFixed.fixedAt === null) return null;
  return {
    id: latestFixed.id,
    version: latestFixed.version,
    fixedAt: latestFixed.fixedAt,
    isViable: latestFixed.isViable,
    maxBid: toCents(latestFixed.maxBidCents),
    totalAtMaxBid: toCents(latestFixed.totalAtMaxBidCents),
    marginAtMaxBid: toCents(latestFixed.marginAtMaxBidCents),
    expectedHoldDays: latestFixed.expectedHoldDays,
    marketValue: toCents(latestFixed.marketValueCents),
  };
}

function mapComparableListing(
  listing: CompareLotRow["listing"],
  marketValue: ReturnType<typeof toCents>,
): ComparableLotItem["listing"] {
  if (!listing) return null;
  return {
    isOpen: listing.status === "open",
    url: listing.url,
    sourceName: listing.source.name,
    endsAt: listing.endsAt,
    damageLevel: listing.damageLevel,
    conditionFlags: listing.conditionFlags,
    inspectionResult: listing.inspectionResult,
    origin: listing.vehicleOrigin,
    marketValue,
    marketValueOrigin: listing.marketValueOrigin,
    marketValueRefMonth: listing.marketValueRefMonth,
  };
}
