import "server-only";

import { cache } from "react";

import { getEstimateContext } from "@/features/listings/queries";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";

import type { FollowedLotBase, FollowedLotsOverview } from "../types";
import {
  estimatePriceForLot,
  isListingOpen,
  limitFitOf,
  listingEstimateSelect,
  listSelect,
  toCents,
  toListItem,
} from "./shared";

/**
 * Base compartilhada de lotes acompanhados ativos sem resultado (memo por requisição, D-85):
 * usada diretamente pela sidebar (`FollowedLotsNav`, sem carregar estimativas) e enriquecida por
 * `getFollowedLotsOverview` no dashboard, evitando duas consultas paralelas na mesma requisição.
 */
export const getFollowedLotsBase = cache(async (): Promise<FollowedLotBase[]> => {
  const user = await requireUser();
  const rows = await db.lot.findMany({
    where: {
      ownerId: user.id,
      archivedAt: null,
      auction: { archivedAt: null },
      isFollowed: true,
      results: { none: {} },
    },
    orderBy: [{ auction: { startsAt: "asc" } }, { lotNumber: "asc" }, { id: "asc" }],
    select: {
      ...listSelect,
      lotUrl: true,
      listing: {
        select: listingEstimateSelect,
      },
    },
  });

  return rows.map(({ listing, lotUrl, ...row }) => ({
    ...toListItem(row),
    lotUrl,
    listing: listing
      ? {
          isOpen: listing.status === "open",
          url: listing.url,
          endsAt: listing.endsAt,
          mileageKm: listing.mileageKm,
          category: listing.category,
          damageLevel: listing.damageLevel,
          fipeCode: listing.fipeCode ?? listing.marketValueFipeCode,
          origin: listing.vehicleOrigin,
          marketValue: toCents(listing.marketValueCents),
        }
      : null,
  }));
});

/**
 * Acompanhados do dashboard (D-44): ativos, marcados e sem resultado, do que encerra primeiro (sem anúncio ou sem
 * data, por último, pela data do leilão). Cada um com o provável do anúncio aberto ligado frente ao limite fixado.
 * Memo por requisição: o cabeçalho conta os que têm o provável acima do limite.
 */
export const getFollowedLotsOverview = cache(async (): Promise<FollowedLotsOverview> => {
  await requireUser();
  const [rows, context] = await Promise.all([getFollowedLotsBase(), getEstimateContext()]);

  const items = rows.map(({ listing, ...item }) => {
    const open = listing !== null && isListingOpen(listing.isOpen, listing.endsAt, context.now);
    const price =
      listing && open
        ? estimatePriceForLot(
            {
              brand: item.brand,
              model: item.model,
              modelYear: item.modelYear,
              mileageKm: listing.mileageKm,
              category: listing.category,
              damageLevel: listing.damageLevel,
              fipeCode: listing.fipeCode,
              origin: listing.origin,
              marketValue: listing.marketValue,
            },
            context.index,
          )
        : null;
    return {
      ...item,
      endsAt: listing?.endsAt ?? null,
      price,
      fit: limitFitOf(price, item.limit),
    };
  });
  // Estável: sem data de fim, mantém a ordem do banco (data do leilão).
  items.sort((a, b) => {
    if (a.endsAt === null || b.endsAt === null) return a.endsAt === b.endsAt ? 0 : a.endsAt === null ? 1 : -1;
    return a.endsAt.getTime() - b.endsAt.getTime();
  });

  return { items, aboveLimit: items.filter((item) => item.fit === "above").length, now: context.now };
});
