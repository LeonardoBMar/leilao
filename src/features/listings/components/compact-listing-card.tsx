import { Car, CircleAlert, CircleCheck, Clock, Eye, type LucideIcon, MapPin, TriangleAlert } from "lucide-react";
import Image from "next/image";

import { RelistHistoryBlock } from "@/components/listings/relist-history-block";
import { Badge, Money } from "@/components/ui";
import type { LimitFit } from "@/domain/listings/estimates";
import { type Cents, cents } from "@/domain/money";
import { formatDateTime } from "@/lib/format";
import {
  DAMAGE_LABELS,
  DAMAGE_VARIANTS,
  LIMIT_FIT_LABELS,
  LIMIT_FIT_VARIANTS,
  priceEvidenceLabel,
} from "@/lib/listing-labels";
import { cn } from "@/lib/utils";

import type { ListingEstimate, ListingListItem } from "../types";
import { TrackerAction } from "./listing-card";
import { CompactListingInspect } from "./listing-quick-drawer";

const COMPACT_FIT_ICONS = {
  comfortable: CircleCheck,
  tight: TriangleAlert,
  above: CircleAlert,
} as const satisfies Record<LimitFit, LucideIcon>;

function compactEstimateSummary(estimate: ListingEstimate | null) {
  const fit = estimate?.fit ?? null;
  const FitIcon = fit ? COMPACT_FIT_ICONS[fit] : null;
  const price = estimate?.price;
  const limit = estimate?.limit;
  const evidence = price ? priceEvidenceLabel(price) : null;
  const limitOrigin =
    limit?.kind === "defaults"
      ? "padrão"
      : limit?.kind === "estimated"
        ? `${limit.n} ${limit.n === 1 ? "análise" : "análises"}`
        : null;
  const headroom =
    limit && limit.kind !== "insufficient" && limit.maxBid !== null && price && price.kind !== "insufficient"
      ? limit.maxBid - price.median
      : null;

  return { fit, FitIcon, price, limit, evidence, limitOrigin, headroom };
}

/** Variante em linha (dashboard): miniatura, título legível, lance com provável, limite, evidência e ações. */
export function CompactCard({
  item,
  bid,
  footer,
}: {
  item: ListingListItem;
  bid: Cents | null;
  footer: React.ReactNode;
}) {
  const { fit, FitIcon, price, limit, evidence, limitOrigin, headroom } = compactEstimateSummary(item.estimate);
  const fullTitle = item.modelYear ? `${item.title} ${item.modelYear}` : item.title;

  return (
    <CompactListingInspect
      item={item}
      fullTitle={fullTitle}
      media={
        item.photoUrl ? (
          <Image src={item.photoUrl} alt="" fill unoptimized loading="lazy" sizes="8rem" className="object-cover" />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-muted-subtle transition-colors group-hover:text-foreground motion-reduce:transition-none">
            <Car aria-hidden="true" className="size-6" />
          </div>
        )
      }
      title={
        <>
          <span className="line-clamp-2">
            {item.title}
            {item.modelYear ? <span className="font-medium text-muted tabular-nums"> {item.modelYear}</span> : null}
          </span>
          <Eye
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-subtle transition-colors duration-150 ease-[var(--ease-out)] group-hover:text-foreground motion-reduce:transition-none"
          />
        </>
      }
      content={
        <>
          <CompactBadgeRow fit={fit} FitIcon={FitIcon} damageLevel={item.damageLevel} />

          <RelistHistoryBlock history={item.relist} variant="inline" className="mt-0.5" />

          <CompactEstimateGrid
            bid={bid}
            price={price}
            limit={limit}
            evidence={evidence}
            limitOrigin={limitOrigin}
            headroom={headroom}
          />

          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <Clock aria-hidden="true" className="size-3.5 shrink-0 text-muted-subtle" />
              Encerra{" "}
              {item.endsAt ? <time dateTime={item.endsAt.toISOString()}>{formatDateTime(item.endsAt)}</time> : "—"}
            </span>
            {item.city && item.state ? (
              <span className="inline-flex items-center gap-1.5">
                <MapPin aria-hidden="true" className="size-3.5 shrink-0 text-muted-subtle" />
                {item.city}/{item.state}
                {item.distanceKm === null ? null : ` · ${Math.round(item.distanceKm)} km`}
              </span>
            ) : null}
          </p>
        </>
      }
      actions={
        <>
          <TrackerAction item={item} openDirectly variant="secondary" />
          {footer}
        </>
      }
    />
  );
}

function CompactBadgeRow({
  fit,
  FitIcon,
  damageLevel,
}: {
  fit: LimitFit | null;
  FitIcon: LucideIcon | null;
  damageLevel: ListingListItem["damageLevel"];
}) {
  if (fit === null && !damageLevel) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {fit !== null && FitIcon ? (
        <Badge variant={LIMIT_FIT_VARIANTS[fit]}>
          <FitIcon aria-hidden="true" className="size-3 shrink-0" />
          {LIMIT_FIT_LABELS[fit]}
        </Badge>
      ) : null}
      {damageLevel ? <Badge variant={DAMAGE_VARIANTS[damageLevel]}>{DAMAGE_LABELS[damageLevel]}</Badge> : null}
    </div>
  );
}

function CompactEstimateGrid({
  bid,
  price,
  limit,
  evidence,
  limitOrigin,
  headroom,
}: {
  bid: Cents | null;
  price: ListingEstimate["price"] | undefined;
  limit: ListingEstimate["limit"] | undefined;
  evidence: string | null;
  limitOrigin: string | null;
  headroom: number | null;
}) {
  return (
    <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-2 tabular-nums">
      <div className="grid gap-0.5">
        <dt className="text-caption text-muted">Lance</dt>
        <dd className="text-label font-semibold whitespace-nowrap text-foreground">
          <Money value={bid} />
        </dd>
      </div>
      {price && price.kind !== "insufficient" ? (
        <div className="grid gap-0.5">
          <dt title="Mediana dos arremates comparáveis no catálogo" className="text-caption text-muted">
            Provável{evidence ? ` (${evidence})` : ""}
          </dt>
          <dd className="text-label font-medium whitespace-nowrap text-foreground-secondary">
            <Money value={price.median} />
          </dd>
        </div>
      ) : null}
      {limit && limit.kind !== "insufficient" ? (
        <div className="grid gap-0.5">
          <dt
            title="Lance máximo estimado segundo suas premissas de custo e margem"
            className="text-caption text-muted"
          >
            Limite{limitOrigin ? ` (${limitOrigin})` : ""}
          </dt>
          <dd className="text-label font-medium whitespace-nowrap text-foreground-secondary">
            {limit.maxBid !== null ? <Money value={limit.maxBid} /> : "Sem lance viável"}
          </dd>
        </div>
      ) : null}
      {headroom !== null ? (
        <div className="grid gap-0.5">
          <dt
            title={
              headroom >= 0
                ? "Diferença estimada entre o limite e o preço provável"
                : "Quanto o preço provável excede o limite estimado"
            }
            className="text-caption text-muted"
          >
            {headroom >= 0 ? "Folga est." : "Acima est."}
          </dt>
          <dd
            className={cn("text-label font-semibold whitespace-nowrap", headroom >= 0 ? "text-success" : "text-error")}
          >
            <Money value={cents(Math.abs(headroom))} />
          </dd>
        </div>
      ) : null}
    </dl>
  );
}
