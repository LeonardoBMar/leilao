import { isEndingToday } from "@/domain/lots/auction-day";

import { getFollowedLotsBase } from "../queries";
import { AuctionDayClient, type AuctionDayLotItem } from "./auction-day-client";

/**
 * Seção "Dia de Pregão · Encerra hoje" do dashboard (D-100): reaproveita `getFollowedLotsBase()`
 * (`React.cache`) sem consulta extra ao banco e só renderiza quando há lotes acompanhados encerrando hoje.
 */
export async function AuctionDaySection() {
  const followed = await getFollowedLotsBase();
  const now = new Date();

  const endingToday: AuctionDayLotItem[] = followed
    .flatMap((lot) => {
      const endsAt = lot.listing?.endsAt ?? null;
      if (!lot.listing?.isOpen || !isEndingToday(endsAt, now) || endsAt === null) return [];
      return [
        {
          id: lot.id,
          lotNumber: lot.lotNumber,
          title: `${lot.brand} ${lot.model} ${lot.modelYear}`,
          auctionName: lot.auction.name,
          endsAtIso: endsAt.toISOString(),
          currentBid: lot.currentBid,
          maxBid: lot.limit?.isViable ? lot.limit.maxBid : null,
          sourceUrl: lot.lotUrl ?? lot.listing?.url ?? null,
          hasListing: lot.listing !== null,
        },
      ];
    })
    .toSorted((a, b) => new Date(a.endsAtIso).getTime() - new Date(b.endsAtIso).getTime());

  if (endingToday.length === 0) return null;

  return (
    <section aria-labelledby="auction-day-heading">
      <AuctionDayClient lots={endingToday} initialNowIso={now.toISOString()} />
    </section>
  );
}
