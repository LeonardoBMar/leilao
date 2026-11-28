import "server-only";

import { checkRefreshCooldown, formatRefreshCooldownMessage } from "@/domain/lots/refresh";
import { type Cents, cents } from "@/domain/money";
import { SOURCES } from "@/sources";
import { listingContractProblems } from "@/sources/shared/contract";

import { db } from "../db";
import { createPoliteFetcher } from "./http";
import { recordTrackedResults, syncTrackedLots } from "./lots";
import { loadActiveRegions, loadPlaceLookup, markGone, recordCheckFailure, saveListing } from "./store";

export type RefreshLotBidError =
  | { code: "not_found" }
  | { code: "no_listing" }
  | { code: "source_inactive" }
  | { code: "source_unavailable" }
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

/**
 * Atualiza sob demanda o anúncio ligado a um lote do usuário (D-100), respeitando o cooldown de 3 min por anúncio
 * para proteger a fonte e manter o custo em R$ 0.
 */
export async function refreshTrackedListingForOwner(
  lotId: string,
  ownerId: string,
  now: Date = new Date(),
): Promise<RefreshLotBidOutcome> {
  const lot = await db.lot.findFirst({
    where: { id: lotId, ownerId },
    select: {
      id: true,
      listing: {
        select: {
          id: true,
          sourceId: true,
          externalId: true,
          lastCheckedAt: true,
          raw: true,
          source: { select: { active: true } },
        },
      },
    },
  });
  if (!lot) return { ok: false, error: { code: "not_found" } };
  if (!lot.listing) return { ok: false, error: { code: "no_listing" } };
  if (!lot.listing.source.active) return { ok: false, error: { code: "source_inactive" } };

  const cooldown = checkRefreshCooldown(lot.listing.lastCheckedAt, now);
  if (!cooldown.allowed) {
    return { ok: false, error: { code: "cooldown", message: formatRefreshCooldownMessage(cooldown) } };
  }

  const adapter = SOURCES.find((source) => source.id === lot.listing?.sourceId);
  if (!adapter) return { ok: false, error: { code: "source_unavailable" } };

  const startedAt = now;
  const http = createPoliteFetcher({
    timeoutMs: ON_DEMAND_TIMEOUT_MS,
    maxAttempts: 2,
    deadline: startedAt.getTime() + ON_DEMAND_DEADLINE_MS,
  });

  const stored = adapter.usesStoredRaw ? lot.listing.raw : undefined;
  const fetched = await adapter.fetchListing(http, lot.listing.externalId, startedAt, stored);

  if (!fetched.ok) {
    if (fetched.gone) {
      await markGone(lot.listing.sourceId, lot.listing.externalId, startedAt, null, fetched.redirected ?? false);
      await recordTrackedResults(startedAt);
      return { ok: true, value: { currentBid: null, status: "gone", checkedAt: startedAt, lotsUpdated: 0 } };
    }
    await recordCheckFailure(lot.listing.sourceId, lot.listing.externalId, startedAt);
    return { ok: false, error: { code: "fetch_failed", detail: fetched.error } };
  }

  const expectedUrl = adapter.listingUrl(lot.listing.externalId);
  const problems = listingContractProblems(fetched.value, {
    externalId: lot.listing.externalId,
    url: expectedUrl,
  });
  if (problems.length > 0) {
    await recordCheckFailure(lot.listing.sourceId, lot.listing.externalId, startedAt);
    return { ok: false, error: { code: "fetch_failed", detail: problems.join("; ") } };
  }

  const [place, regions] = await Promise.all([loadPlaceLookup(), loadActiveRegions()]);
  await saveListing(lot.listing.sourceId, fetched.value, { now: startedAt, place, regions });
  const lotsUpdated = await syncTrackedLots(startedAt);
  await recordTrackedResults(startedAt);

  return {
    ok: true,
    value: {
      currentBid: fetched.value.currentBid !== null ? cents(fetched.value.currentBid) : null,
      status: fetched.value.status,
      checkedAt: startedAt,
      lotsUpdated,
    },
  };
}
