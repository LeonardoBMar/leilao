import "server-only";

import { resolveMunicipalityLookup } from "@/domain/listings/place";
import { isFinalStatus, type ListingStatus } from "@/domain/listings/types";
import { checkRefreshCooldown, formatRefreshCooldownMessage, REFRESH_COOLDOWN_MS } from "@/domain/lots/refresh";
import { type Cents, cents } from "@/domain/money";
import { SOURCES } from "@/sources";
import { listingContractProblems } from "@/sources/shared/contract";

import { db } from "../db";
import { checkUserRateLimit } from "../rate-limit";
import { createPoliteFetcher } from "./http";
import { recordTrackedResults, syncTrackedLots } from "./lots";
import { loadActiveRegions, markGone, type PlaceLookup, recordCheckFailure, saveListing } from "./store";

export type RefreshLotBidError =
  | { code: "not_found" }
  | { code: "no_listing" }
  | { code: "already_finalized" }
  | { code: "source_inactive" }
  | { code: "source_unavailable" }
  | { code: "rate_limited" }
  | { code: "cooldown"; message: string }
  | { code: "fetch_failed"; detail: string };

export type RefreshLotBidSuccess = {
  currentBid: Cents | null;
  status: string;
  checkedAt: Date;
  lotsUpdated: number;
};

export type RefreshLotBidOutcome = { ok: true; value: RefreshLotBidSuccess } | { ok: false; error: RefreshLotBidError };

const ON_DEMAND_TIMEOUT_MS = 8_000;
const ON_DEMAND_DEADLINE_MS = 12_000;
const USER_REFRESH_LIMIT = 15;
const USER_REFRESH_WINDOW_MS = 60_000;

/** Lookup pontual de 1 município no banco (evita carregar ~5.570 linhas por clique do usuário). */
async function singlePlaceLookup(city: string | null, state: string | null): Promise<PlaceLookup> {
  const target = resolveMunicipalityLookup(city, state);
  if (!target) return () => null;
  const row = await db.municipality.findUnique({
    where: { nameKey_state: { nameKey: target.nameKey, state: target.state } },
    select: { ibgeCode: true, latitude: true, longitude: true },
  });
  return () => (row ? { ibgeCode: row.ibgeCode, latitude: row.latitude, longitude: row.longitude } : null);
}

type RefreshListingRow = {
  id: string;
  sourceId: string;
  externalId: string;
  status: ListingStatus;
  currentBidCents: number | null;
  lastSeenAt: Date;
  lastCheckedAt: Date;
  raw: unknown;
  source: { active: boolean };
};

type OwnerScope = { listingId: string; ownerId: string };
type SourceAdapterEntry = (typeof SOURCES)[number];

/**
 * Atualiza sob demanda o anúncio ligado a um lote do usuário (D-100), com:
 * - rate-limit por usuário (15 req/min);
 * - bloqueio de anúncios já com desfecho definitivo;
 * - claim atômico do cooldown de 3 min no banco antes do fetch (elimina TOCTOU entre abas/cliques paralelos).
 */
export async function refreshTrackedListingForOwner(
  lotId: string,
  ownerId: string,
  now: Date = new Date(),
  clock: () => number = Date.now,
): Promise<RefreshLotBidOutcome> {
  const rate = checkUserRateLimit(ownerId, "refresh-lot", USER_REFRESH_LIMIT, USER_REFRESH_WINDOW_MS, now.getTime());
  if (!rate.allowed) return { ok: false, error: { code: "rate_limited" } };

  const listing = await loadOwnedLotListing(lotId, ownerId);
  if ("error" in listing) return { ok: false, error: listing.error };

  const ownerScope: OwnerScope = { listingId: listing.id, ownerId };
  if (isFinalStatus(listing.status)) return syncFinalizedListing(listing, now, ownerScope);
  if (!listing.source.active) return { ok: false, error: { code: "source_inactive" } };

  const cooldownOutcome = await syncDuringCooldown(listing, now, ownerScope);
  if (cooldownOutcome !== null) return cooldownOutcome;

  const adapter = SOURCES.find((source) => source.id === listing.sourceId);
  if (!adapter) return { ok: false, error: { code: "source_unavailable" } };

  // Claim atômico do cooldown antes do fetch HTTP: impede que cliques paralelos batam juntos na fonte.
  const previousLastCheckedAt = listing.lastCheckedAt;
  if (!(await claimRefreshCooldown(listing.id, now))) {
    return {
      ok: false,
      error: {
        code: "cooldown",
        message: "Consulta já em andamento ou atualizada recentemente. Aguarde alguns minutos.",
      },
    };
  }

  let listingPersisted = false;
  try {
    return await executeRefreshFetch(listing, adapter, ownerScope, now, clock, () => {
      listingPersisted = true;
    });
  } catch (error) {
    // Reverte o claim do cooldown só se falhou antes de persistir o anúncio atualizado.
    if (!listingPersisted) {
      await db.listing
        .updateMany({
          where: { id: listing.id, lastCheckedAt: now },
          data: { lastCheckedAt: previousLastCheckedAt },
        })
        .catch(() => {});
    }
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, error: { code: "fetch_failed", detail } };
  }
}

async function loadOwnedLotListing(
  lotId: string,
  ownerId: string,
): Promise<RefreshListingRow | { error: RefreshLotBidError }> {
  const lot = await db.lot.findFirst({
    where: { id: lotId, ownerId },
    select: {
      id: true,
      listing: {
        select: {
          id: true,
          sourceId: true,
          externalId: true,
          status: true,
          currentBidCents: true,
          lastSeenAt: true,
          lastCheckedAt: true,
          raw: true,
          source: { select: { active: true } },
        },
      },
    },
  });
  if (!lot) return { error: { code: "not_found" } };
  if (!lot.listing) return { error: { code: "no_listing" } };
  return lot.listing;
}

async function syncFinalizedListing(
  listing: RefreshListingRow,
  now: Date,
  ownerScope: OwnerScope,
): Promise<RefreshLotBidOutcome> {
  // Em ambiente multi-usuário, outro dono pode ter finalizado o anúncio no catálogo global: sincroniza este lote sem HTTP.
  const lotsUpdated = await syncTrackedLots(new Date(0), ownerScope);
  const { recorded } = await recordTrackedResults(now, ownerScope);
  if (lotsUpdated === 0 && recorded === 0) return { ok: false, error: { code: "already_finalized" } };
  return {
    ok: true,
    value: {
      currentBid: listing.currentBidCents !== null ? cents(listing.currentBidCents) : null,
      status: listing.status,
      checkedAt: listing.lastCheckedAt,
      lotsUpdated,
    },
  };
}

async function syncDuringCooldown(
  listing: RefreshListingRow,
  now: Date,
  ownerScope: OwnerScope,
): Promise<RefreshLotBidOutcome | null> {
  const cooldown = checkRefreshCooldown(listing.lastCheckedAt, now);
  if (cooldown.allowed) return null;

  // Só sincroniza localmente quando `lastSeenAt >= lastCheckedAt` (dados realmente persistidos, não um claim em voo).
  if (listing.lastSeenAt.getTime() >= listing.lastCheckedAt.getTime()) {
    const lotsUpdated = await syncTrackedLots(new Date(0), ownerScope);
    if (lotsUpdated > 0) {
      return {
        ok: true,
        value: {
          currentBid: listing.currentBidCents !== null ? cents(listing.currentBidCents) : null,
          status: listing.status,
          checkedAt: listing.lastCheckedAt,
          lotsUpdated,
        },
      };
    }
  }
  return { ok: false, error: { code: "cooldown", message: formatRefreshCooldownMessage(cooldown) } };
}

async function claimRefreshCooldown(listingId: string, now: Date): Promise<boolean> {
  const cutoff = new Date(now.getTime() - REFRESH_COOLDOWN_MS);
  const claimed = await db.listing.updateMany({
    where: { id: listingId, lastCheckedAt: { lte: cutoff } },
    data: { lastCheckedAt: now },
  });
  return claimed.count > 0;
}

async function executeRefreshFetch(
  listing: RefreshListingRow,
  adapter: SourceAdapterEntry,
  ownerScope: OwnerScope,
  now: Date,
  clock: () => number,
  markPersisted: () => void,
): Promise<RefreshLotBidOutcome> {
  const fetchStartedMs = clock();
  const http = createPoliteFetcher({
    timeoutMs: ON_DEMAND_TIMEOUT_MS,
    maxAttempts: 2,
    now: clock,
    deadline: fetchStartedMs + ON_DEMAND_DEADLINE_MS,
  });

  const stored = adapter.usesStoredRaw ? listing.raw : undefined;
  const fetched = await adapter.fetchListing(http, listing.externalId, now, stored);
  // Garante timestamp estritamente posterior ao claim pré-fetch para que `shouldSyncBid` enxergue a persistência.
  const persistedAt = new Date(now.getTime() + Math.max(1, clock() - fetchStartedMs));

  if (!fetched.ok) {
    if (fetched.gone) {
      const marked = await markGone(
        listing.sourceId,
        listing.externalId,
        persistedAt,
        null,
        fetched.redirected ?? false,
      );
      if (marked) {
        markPersisted();
        await recordTrackedResults(persistedAt, ownerScope);
        return { ok: true, value: { currentBid: null, status: "gone", checkedAt: persistedAt, lotsUpdated: 0 } };
      }
    }
    await recordCheckFailure(listing.sourceId, listing.externalId, persistedAt);
    return { ok: false, error: { code: "fetch_failed", detail: fetched.error } };
  }

  const problems = listingContractProblems(fetched.value, {
    externalId: listing.externalId,
    url: adapter.listingUrl(listing.externalId),
  });
  if (problems.length > 0) {
    await recordCheckFailure(listing.sourceId, listing.externalId, persistedAt);
    return { ok: false, error: { code: "fetch_failed", detail: problems.join("; ") } };
  }

  const [place, regions] = await Promise.all([
    singlePlaceLookup(fetched.value.location.city, fetched.value.location.state),
    loadActiveRegions(),
  ]);
  await saveListing(listing.sourceId, fetched.value, { now: persistedAt, place, regions });
  markPersisted();
  const lotsUpdated = await syncTrackedLots(persistedAt, ownerScope);
  await recordTrackedResults(persistedAt, ownerScope);

  return {
    ok: true,
    value: {
      currentBid: fetched.value.currentBid !== null ? cents(fetched.value.currentBid) : null,
      status: fetched.value.status,
      checkedAt: persistedAt,
      lotsUpdated,
    },
  };
}
