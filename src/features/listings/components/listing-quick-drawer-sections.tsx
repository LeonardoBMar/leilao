"use client";

import { Car, ClipboardCheck } from "lucide-react";
import Image from "next/image";

import { Badge, ButtonLink, DrawerFooter, Money } from "@/components/ui";
import type { Cents } from "@/domain/money";
import { formatRatio } from "@/lib/format";
import {
  CONDITION_FLAG_LABELS,
  DAMAGE_LABELS,
  DAMAGE_VARIANTS,
  INSPECTION_LABELS,
  INSPECTION_VARIANTS,
  LIMIT_FIT_LABELS,
  LIMIT_FIT_VARIANTS,
  LISTING_STATUS_LABELS,
  LISTING_STATUS_VARIANTS,
  marketValueOriginLabel,
  priceBasisLabel,
  priceEvidenceLabel,
} from "@/lib/listing-labels";

import type { ListingEstimate, ListingListItem } from "../types";
import { AddToTrackerButton } from "./add-to-tracker-button";

export function QuickDrawerPhoto({ item, isOpen }: { item: ListingListItem; isOpen: boolean }) {
  return (
    <div className="relative aspect-4/3 w-full overflow-hidden rounded-lg bg-surface-subtle">
      {item.photoUrl ? (
        <Image
          src={item.photoUrl}
          alt=""
          fill
          unoptimized
          sizes="(min-width: 768px) 32rem, 100vw"
          className="object-cover"
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-muted-subtle">
          <Car aria-hidden="true" className="size-10" />
          <span className="text-caption text-muted">{isOpen ? "Fotos em breve" : "Sem fotos"}</span>
        </div>
      )}
      <Badge variant={LISTING_STATUS_VARIANTS[item.status]} className="absolute top-2.5 left-2.5 bg-surface/95">
        {LISTING_STATUS_LABELS[item.status]}
      </Badge>
    </div>
  );
}

export function QuickDrawerConditionList({ item }: { item: ListingListItem }) {
  if (item.damageLevel === null && item.conditionFlags.length === 0 && item.inspection === null) return null;

  return (
    <ul aria-label="Condição informada pelo leiloeiro" className="flex flex-wrap gap-1.5">
      {item.damageLevel ? (
        <li>
          <Badge variant={DAMAGE_VARIANTS[item.damageLevel]}>{DAMAGE_LABELS[item.damageLevel]}</Badge>
        </li>
      ) : null}
      {item.conditionFlags.map((flag) => (
        <li key={flag}>
          <Badge variant="outline">{CONDITION_FLAG_LABELS[flag]}</Badge>
        </li>
      ))}
      {item.inspection ? (
        <li>
          <Badge variant={INSPECTION_VARIANTS[item.inspection]} title={item.inspectionNotes ?? undefined}>
            {INSPECTION_LABELS[item.inspection]}
          </Badge>
        </li>
      ) : null}
    </ul>
  );
}

export function QuickDrawerEstimateSummary({
  item,
  isOpen,
  bid,
}: {
  item: ListingListItem;
  isOpen: boolean;
  bid: Cents | null;
}) {
  const ratio = bid !== null && item.marketValue !== null && item.marketValue > 0 ? bid / item.marketValue : null;
  const marketOrigin = marketValueOriginLabel(item.marketValueOrigin, item.marketValueRefMonth);
  const { estimate } = item;
  const fit = estimate?.fit ?? null;

  return (
    <>
      <div className="grid gap-3 rounded-lg border border-border bg-surface-subtle p-4 sm:grid-cols-2">
        <div className="grid content-start gap-1">
          <p className="text-caption text-muted">
            {isOpen ? (item.currentBid ? "Lance atual" : "Lance inicial") : "Lance final"}
          </p>
          <p className="text-heading-2 font-semibold text-foreground tabular-nums">
            <Money value={bid} />
          </p>
          {item.marketValue !== null ? (
            <p className="text-caption text-muted tabular-nums">
              Mercado{marketOrigin ? ` ${marketOrigin}` : ""} <Money value={item.marketValue} />
              {ratio !== null ? ` (${formatRatio(ratio)})` : null}
            </p>
          ) : null}
        </div>

        {estimate ? (
          <div className="grid content-start gap-1 border-t border-border-strong pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
            <p className="text-caption text-muted">Provável × limite estimado</p>
            <p className="text-heading-2 font-semibold text-foreground tabular-nums">
              {estimate.price.kind === "insufficient" ? (
                <span className="text-body font-normal text-muted">
                  Sem base ({estimate.price.comparables}/{estimate.price.needed})
                </span>
              ) : (
                <Money value={estimate.price.median} />
              )}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-caption text-muted tabular-nums">
              {estimate.limit.kind === "insufficient" ? (
                <span>Sem limite estimado</span>
              ) : estimate.limit.maxBid === null ? (
                <span>Sem lance viável</span>
              ) : (
                <span>
                  Limite <Money value={estimate.limit.maxBid} className="font-medium text-foreground" />
                </span>
              )}
              {fit ? <Badge variant={LIMIT_FIT_VARIANTS[fit]}>{LIMIT_FIT_LABELS[fit]}</Badge> : null}
            </div>
          </div>
        ) : null}
      </div>

      {estimate ? <EstimateExplanations estimate={estimate} /> : null}
    </>
  );
}

function EstimateExplanations({ estimate }: { estimate: ListingEstimate }) {
  return (
    <ul className="grid gap-1 text-caption text-muted">
      {estimate.price.kind === "comparables" ? (
        <li>
          Provável ({priceEvidenceLabel(estimate.price)}): {priceBasisLabel(estimate.price)}. Metade das próximas vendas
          deve ficar entre <Money value={estimate.price.low} /> e <Money value={estimate.price.high} />.
        </li>
      ) : estimate.price.kind === "market_ratio" ? (
        <li>
          Provável: {formatRatio(estimate.price.ratio.median)} do mercado na mesma categoria e condição (faixa{" "}
          {formatRatio(estimate.price.ratio.low)} a {formatRatio(estimate.price.ratio.high)}; n={estimate.price.n}).
        </li>
      ) : null}
      {estimate.limit.kind !== "insufficient" ? (
        <li>
          Limite:{" "}
          {estimate.limit.kind === "defaults"
            ? "premissas padrão (pessimistas de propósito)."
            : `${estimate.limit.n} análises parecidas${estimate.limit.marketValueFrom === "listing" ? ", venda pela FIPE do anúncio" : ""}.`}
        </li>
      ) : null}
    </ul>
  );
}

export function QuickDrawerFooterActions({
  item,
  isFooterBusy,
  onBusyChange,
  onClose,
}: {
  item: ListingListItem;
  isFooterBusy: boolean;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
}) {
  return (
    <DrawerFooter>
      {item.trackedLotId ? (
        <ButtonLink href={`/lotes/${item.trackedLotId}`} onClick={onClose}>
          <ClipboardCheck aria-hidden="true" />
          Ver minha análise
        </ButtonLink>
      ) : item.trackable ? (
        <>
          <AddToTrackerButton
            listingId={item.id}
            mode="stay"
            label="Salvar na fila"
            variant="secondary"
            size="md"
            className="w-full md:w-auto"
            disabled={isFooterBusy}
            onPendingChange={onBusyChange}
            onAdded={onClose}
          />
          <AddToTrackerButton
            listingId={item.id}
            mode="open"
            label="Analisar agora"
            variant="primary"
            size="md"
            className="w-full md:w-auto"
            disabled={isFooterBusy}
            onPendingChange={onBusyChange}
          />
        </>
      ) : null}
    </DrawerFooter>
  );
}
