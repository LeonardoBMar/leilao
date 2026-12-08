import "server-only";

import { cache } from "react";

import type { DamageLevel } from "@/domain/listings/condition";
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

type KmWindow = {
  minKm: number;
  maxKm: number;
  earliestCutoff: Date;
  latestRef: Date;
};

type BucketGroup = {
  sourceId: string;
  vehicleKey: string;
  modelYear: number;
  damageLevel: DamageLevel | null;
  windows: KmWindow[];
};

/** Mescla apenas janelas de km sobrepostas para manter cada range scan estreito no índice. */
function mergeKmWindows(windows: readonly KmWindow[]): KmWindow[] {
  if (windows.length <= 1) return [...windows];
  const sorted = [...windows].sort((a, b) => a.minKm - b.minKm);
  const first = sorted[0];
  if (!first) return [];
  const merged: KmWindow[] = [{ ...first }];

  for (let index = 1; index < sorted.length; index += 1) {
    const current = sorted[index];
    const last = merged[merged.length - 1];
    if (!current || !last) continue;
    if (current.minKm <= last.maxKm) {
      if (current.maxKm > last.maxKm) last.maxKm = current.maxKm;
      if (current.earliestCutoff.getTime() < last.earliestCutoff.getTime()) {
        last.earliestCutoff = current.earliestCutoff;
      }
      if (current.latestRef.getTime() > last.latestRef.getTime()) {
        last.latestRef = current.latestRef;
      }
    } else {
      merged.push({ ...current });
    }
  }

  return merged;
}

/**
 * Busca em batch o histórico de reaparições anteriores para um conjunto de anúncios da mesma página/tela.
 * Executa no máximo 1 query no banco, aproveitando o índice parcial `listings_relist_lookup_idx` com faixas estreitas
 * de quilometragem (apenas intervalos sobrepostos são fundidos) e filtro de `damageLevel`.
 */
export async function findRelistHistories(
  rows: readonly RelistListingRow[],
  now: Date = new Date(),
): Promise<Map<string, RelistHistory>> {
  const result = new Map<string, RelistHistory>();
  if (rows.length === 0) return result;

  const eligible = rows.map(toRelistRecord).filter(isRelistEligible);
  if (eligible.length === 0) return result;

  const buckets = groupEligibleBuckets(eligible);
  if (buckets.size === 0) return result;

  const candidateRows = await db.listing.findMany({
    where: { OR: buildRelistOrClauses(buckets) },
    select: relistListingSelect,
  });
  const candidatesByBucket = indexCandidatesByBucket(candidateRows);

  for (const target of eligible) {
    if (target.vehicleKey === null || target.modelYear === null) continue;
    const key = bucketKey(target.sourceId, target.vehicleKey, target.modelYear, target.damageLevel);
    const candidates = candidatesByBucket.get(key);
    if (!candidates || candidates.length === 0) continue;
    const history = detectRelistHistory(target, candidates, now);
    if (history) result.set(target.id, history);
  }

  return result;
}

function groupEligibleBuckets(eligible: readonly RelistRecord[]): Map<string, BucketGroup> {
  const buckets = new Map<string, BucketGroup>();
  for (const record of eligible) {
    if (record.vehicleKey === null || record.modelYear === null || record.mileageKm === null) continue;
    const key = bucketKey(record.sourceId, record.vehicleKey, record.modelYear, record.damageLevel);
    const refDate = relistReferenceDate(record);
    const window: KmWindow = {
      minKm: Math.max(1, record.mileageKm - RELIST_MAX_MILEAGE_DIFF_KM),
      maxKm: record.mileageKm + RELIST_MAX_MILEAGE_DIFF_KM,
      earliestCutoff: relistLookbackCutoff(refDate, RELIST_LOOKBACK_DAYS),
      latestRef: refDate,
    };

    const existing = buckets.get(key);
    if (existing) {
      existing.windows.push(window);
    } else {
      buckets.set(key, {
        sourceId: record.sourceId,
        vehicleKey: record.vehicleKey,
        modelYear: record.modelYear,
        damageLevel: record.damageLevel,
        windows: [window],
      });
    }
  }
  return buckets;
}

function buildRelistOrClauses(buckets: ReadonlyMap<string, BucketGroup>): Prisma.ListingWhereInput[] {
  const orClauses: Prisma.ListingWhereInput[] = [];
  for (const bucket of buckets.values()) {
    for (const range of mergeKmWindows(bucket.windows)) {
      orClauses.push({
        sourceId: bucket.sourceId,
        vehicleKey: bucket.vehicleKey,
        modelYear: bucket.modelYear,
        damageLevel: bucket.damageLevel,
        mileageKm: { gte: range.minKm, lte: range.maxKm },
        // Pré-filtro temporal alinhado ao superset de `relistReferenceDate` (evita descartar candidatos válidos).
        AND: [
          {
            OR: [
              { endsAt: { gte: range.earliestCutoff } },
              { endsAt: null, lastSeenAt: { gte: range.earliestCutoff } },
              { status: "withdrawn", lastSeenAt: { gte: range.earliestCutoff } },
            ],
          },
          {
            OR: [
              { endsAt: { lt: range.latestRef } },
              { endsAt: null, lastSeenAt: { lt: range.latestRef } },
              { status: "withdrawn", lastSeenAt: { lt: range.latestRef } },
            ],
          },
        ],
      });
    }
  }
  return orClauses;
}

function indexCandidatesByBucket(candidateRows: readonly RelistListingRow[]): Map<string, RelistRecord[]> {
  const candidatesByBucket = new Map<string, RelistRecord[]>();
  for (const row of candidateRows) {
    const record = toRelistRecord(row);
    if (record.vehicleKey === null || record.modelYear === null) continue;
    const key = bucketKey(record.sourceId, record.vehicleKey, record.modelYear, record.damageLevel);
    const list = candidatesByBucket.get(key);
    if (list) list.push(record);
    else candidatesByBucket.set(key, [record]);
  }
  return candidatesByBucket;
}

/**
 * Mapa por requisição (React.cache) para evitar query duplicada quando `getLot` e `getAnalysis`
 * consultam o mesmo `listing` na mesma rota (ex.: `/lotes/[id]/dossie`), sem refazer `findUnique`.
 */
const requestRelistCache = cache(() => new Map<string, Promise<RelistHistory | null>>());

/** Atalho para um único anúncio (ficha do lote e tela de análise), deduplicado por requisição. */
export function findRelistHistory(row: RelistListingRow | null, now: Date = new Date()): Promise<RelistHistory | null> {
  if (!row) return Promise.resolve(null);
  if (!isRelistEligible(toRelistRecord(row))) return Promise.resolve(null);

  const store = requestRelistCache();
  const cached = store.get(row.id);
  if (cached) return cached;

  const pending = findRelistHistories([row], now).then((histories) => histories.get(row.id) ?? null);
  store.set(row.id, pending);
  return pending;
}

function bucketKey(sourceId: string, vehicleKey: string, modelYear: number, damageLevel: DamageLevel | null): string {
  return `${sourceId}|${vehicleKey}|${modelYear}|${damageLevel ?? "none"}`;
}
