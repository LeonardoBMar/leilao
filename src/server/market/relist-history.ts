import "server-only";

import {
  detectRelistHistory,
  isRelistEligible,
  RELIST_LOOKBACK_DAYS,
  RELIST_MAX_MILEAGE_DIFF_KM,
  type RelistHistory,
  relistLookbackCutoff,
  type RelistRecord,
  relistReferenceDate,
} from "@/domain/listings/relist";
import { cents } from "@/domain/money";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";

/**
 * Campos mínimos de `Listing` para detectar reaparições (D-102).
 * Exportado para ser espalhado no `select` de catálogo, lote e análise sem divergência de colunas.
 */
export const relistListingSelect = {
  id: true,
  sourceId: true,
  externalId: true,
  url: true,
  lotNumber: true,
  auctionExternalId: true,
  auctionName: true,
  vehicleKey: true,
  modelYear: true,
  manufactureYear: true,
  damageLevel: true,
  mileageKm: true,
  municipalityId: true,
  city: true,
  state: true,
  yardName: true,
  color: true,
  fuel: true,
  fipeCode: true,
  marketValueFipeCode: true,
  sellerName: true,
  status: true,
  currentBidCents: true,
  minimumBidCents: true,
  finalBidCents: true,
  bidCount: true,
  firstSeenAt: true,
  lastSeenAt: true,
  endsAt: true,
} satisfies Prisma.ListingSelect;

export type RelistListingRow = Prisma.ListingGetPayload<{ select: typeof relistListingSelect }>;

const toCents = (value: number | null) => (value === null ? null : cents(value));

/** Converte linha do Prisma para o registro puro de domínio. */
export function toRelistRecord(row: RelistListingRow): RelistRecord {
  return {
    id: row.id,
    sourceId: row.sourceId,
    externalId: row.externalId,
    url: row.url,
    lotNumber: row.lotNumber,
    auctionExternalId: row.auctionExternalId,
    auctionName: row.auctionName,
    vehicleKey: row.vehicleKey,
    modelYear: row.modelYear,
    manufactureYear: row.manufactureYear,
    damageLevel: row.damageLevel,
    mileageKm: row.mileageKm,
    municipalityId: row.municipalityId,
    city: row.city,
    state: row.state,
    yardName: row.yardName,
    color: row.color,
    fuel: row.fuel,
    fipeCode: row.fipeCode ?? row.marketValueFipeCode,
    sellerName: row.sellerName,
    status: row.status,
    currentBid: toCents(row.currentBidCents),
    minimumBid: toCents(row.minimumBidCents),
    finalBid: toCents(row.finalBidCents),
    bidCount: row.bidCount,
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
    endsAt: row.endsAt,
  };
}

/**
 * Busca em batch o histórico de reaparições anteriores para um conjunto de anúncios da mesma página/tela.
 * Executa no máximo 1 query no banco, aproveitando o índice parcial `listings_relist_lookup_idx`.
 */
export async function findRelistHistories(
  rows: readonly RelistListingRow[],
  now: Date = new Date(),
): Promise<Map<string, RelistHistory>> {
  const result = new Map<string, RelistHistory>();
  if (rows.length === 0) return result;

  const eligible = rows.map(toRelistRecord).filter(isRelistEligible);
  if (eligible.length === 0) return result;

  // Agrupa por (sourceId, vehicleKey, modelYear) e calcula a faixa estreita de km e o corte temporal.
  type BucketBounds = {
    sourceId: string;
    vehicleKey: string;
    modelYear: number;
    minKm: number;
    maxKm: number;
    earliestCutoff: Date;
    latestRef: Date;
  };
  const buckets = new Map<string, BucketBounds>();

  for (const record of eligible) {
    if (record.vehicleKey === null || record.modelYear === null || record.mileageKm === null) continue;
    const key = bucketKey(record.sourceId, record.vehicleKey, record.modelYear);
    const refDate = relistReferenceDate(record);
    const cutoff = relistLookbackCutoff(refDate, RELIST_LOOKBACK_DAYS);
    const lowKm = Math.max(1, record.mileageKm - RELIST_MAX_MILEAGE_DIFF_KM);
    const highKm = record.mileageKm + RELIST_MAX_MILEAGE_DIFF_KM;

    const current = buckets.get(key);
    if (!current) {
      buckets.set(key, {
        sourceId: record.sourceId,
        vehicleKey: record.vehicleKey,
        modelYear: record.modelYear,
        minKm: lowKm,
        maxKm: highKm,
        earliestCutoff: cutoff,
        latestRef: refDate,
      });
    } else {
      if (lowKm < current.minKm) current.minKm = lowKm;
      if (highKm > current.maxKm) current.maxKm = highKm;
      if (cutoff.getTime() < current.earliestCutoff.getTime()) current.earliestCutoff = cutoff;
      if (refDate.getTime() > current.latestRef.getTime()) current.latestRef = refDate;
    }
  }

  if (buckets.size === 0) return result;

  const orClauses: Prisma.ListingWhereInput[] = Array.from(buckets.values()).map((bucket) => ({
    sourceId: bucket.sourceId,
    vehicleKey: bucket.vehicleKey,
    modelYear: bucket.modelYear,
    mileageKm: { gte: bucket.minKm, lte: bucket.maxKm },
    // Filtro grosseiro no banco; a janela exata por alvo é validada em `matchesRelistCandidate`.
    lastSeenAt: { gte: bucket.earliestCutoff },
    firstSeenAt: { lt: bucket.latestRef },
  }));

  const candidateRows = await db.listing.findMany({
    where: { OR: orClauses },
    select: relistListingSelect,
  });

  const candidatesByBucket = new Map<string, RelistRecord[]>();
  for (const row of candidateRows) {
    const record = toRelistRecord(row);
    if (record.vehicleKey === null || record.modelYear === null) continue;
    const key = bucketKey(record.sourceId, record.vehicleKey, record.modelYear);
    const list = candidatesByBucket.get(key);
    if (list) list.push(record);
    else candidatesByBucket.set(key, [record]);
  }

  for (const target of eligible) {
    if (target.vehicleKey === null || target.modelYear === null) continue;
    const key = bucketKey(target.sourceId, target.vehicleKey, target.modelYear);
    const candidates = candidatesByBucket.get(key);
    if (!candidates || candidates.length === 0) continue;
    const history = detectRelistHistory(target, candidates, now);
    if (history) result.set(target.id, history);
  }

  return result;
}

/** Atalho para um único anúncio (ficha do lote e tela de análise). */
export async function findRelistHistory(
  row: RelistListingRow | null,
  now: Date = new Date(),
): Promise<RelistHistory | null> {
  if (!row) return null;
  const histories = await findRelistHistories([row], now);
  return histories.get(row.id) ?? null;
}

function bucketKey(sourceId: string, vehicleKey: string, modelYear: number): string {
  return `${sourceId}|${vehicleKey}|${modelYear}`;
}
