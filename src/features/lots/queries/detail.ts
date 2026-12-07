import "server-only";

import { lotBidSteps } from "@/domain/lots/bid-history";
import { parseDiligenceChecklist } from "@/domain/lots/diligence";
import { cents } from "@/domain/money";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";
import { findRelistHistory, relistListingSelect } from "@/server/market/relist-history";
import { getRecentEstimateIndex } from "@/server/market/sold-sales";

import { parseStoredNoticeAudit } from "../stored-notice-audit";
import type { LotDetail } from "../types";
import { estimatePriceForLot, isListingOpen, limitFitOf, listSelect, toCents, toListItem } from "./shared";

/** Confirma posse do lote sem carregar detalhes (evita I/O ou parsing pesado em ações públicas). */
export async function hasOwnedLot(id: string): Promise<boolean> {
  const user = await requireUser();
  const row = await db.lot.findFirst({
    where: { id, ownerId: user.id },
    select: { id: true },
  });
  return row !== null;
}

/** `null` para inexistente ou de outro dono; quem renderiza decide `notFound()`. */
export async function getLot(id: string): Promise<LotDetail | null> {
  const user = await requireUser();
  const row = await db.lot.findFirst({
    where: { id, ownerId: user.id },
    select: {
      ...listSelect,
      manufactureYear: true,
      mileageKm: true,
      startingBidCents: true,
      lotUrl: true,
      notes: true,
      updatedAt: true,
      diligenceChecklist: true,
      noticeAudit: true,
      postAuction: { select: { privatePlate: true } },
      listing: {
        select: {
          ...relistListingSelect,
          lastCheckedAt: true,
          source: { select: { name: true } },
          category: true,
          vehicleOrigin: true,
          marketValueCents: true,
          marketValueOrigin: true,
          marketValueRefMonth: true,
          observations: {
            where: { bidCents: { gt: 0 } },
            orderBy: { observedAt: "asc" },
            select: { observedAt: true, bidCents: true },
          },
        },
      },
      _count: { select: { results: true, analyses: { where: { status: "fixed" } } } },
    },
  });
  if (!row) return null;

  const item = toListItem(row);
  const { listing } = row;
  const marketValue = toCents(listing?.marketValueCents ?? null);
  const now = new Date();
  const needsPriceEstimate = listing !== null && isListingOpen(listing.status === "open", listing.endsAt, now);
  const [estimateIndex, relist] = await Promise.all([
    needsPriceEstimate ? getRecentEstimateIndex() : Promise.resolve(null),
    findRelistHistory(listing, now),
  ]);
  const price =
    listing && estimateIndex
      ? estimatePriceForLot(
          {
            brand: item.brand,
            model: item.model,
            modelYear: item.modelYear,
            mileageKm: row.mileageKm ?? listing.mileageKm,
            category: listing.category,
            damageLevel: listing.damageLevel,
            fipeCode: listing.fipeCode ?? listing.marketValueFipeCode,
            origin: listing.vehicleOrigin,
            marketValue,
          },
          estimateIndex,
        )
      : null;

  return {
    ...item,
    manufactureYear: row.manufactureYear,
    mileageKm: row.mileageKm,
    startingBid: toCents(row.startingBidCents),
    lotUrl: row.lotUrl,
    notes: row.notes,
    fixedAnalysisCount: row._count.analyses,
    resultCount: row._count.results,
    updatedAt: row.updatedAt,
    diligence: parseDiligenceChecklist(row.diligenceChecklist),
    noticeAudit: parseStoredNoticeAudit(row.noticeAudit),
    privatePlate: row.postAuction?.privatePlate ?? null,
    relist,
    tracking: listing && {
      sourceName: listing.source.name,
      lastCheckedAt: listing.lastCheckedAt,
      endsAt: listing.endsAt,
      market:
        marketValue === null || listing.marketValueOrigin === null
          ? null
          : { value: marketValue, origin: listing.marketValueOrigin, refMonth: listing.marketValueRefMonth },
      price,
      fit: limitFitOf(price, item.limit),
      bidSteps: lotBidSteps(
        listing.observations.flatMap((observation) =>
          observation.bidCents === null
            ? []
            : [{ observedAt: observation.observedAt, bid: cents(observation.bidCents) }],
        ),
      ),
    },
  };
}
