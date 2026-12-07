"use client";

import { Badge, TableCell, TableRow } from "@/components/ui";
import { formatLiveCountdown } from "@/domain/lots/auction-day";
import type { buildLotComparison } from "@/domain/lots/compare";
import { formatBRL, formatClosingCountdown, formatKm, formatShortDateTime } from "@/lib/format";
import {
  CONDITION_FLAG_LABELS,
  DAMAGE_LABELS,
  DAMAGE_VARIANTS,
  INSPECTION_LABELS,
  INSPECTION_VARIANTS,
} from "@/lib/listing-labels";
import { cn } from "@/lib/utils";

import type { ComparableLotItem } from "../../types";
import { RefreshLotBidButton } from "../refresh-lot-bid-button";

type LotComparison = ReturnType<typeof buildLotComparison>;

function VehicleConditionCell({ lot }: { lot: ComparableLotItem }) {
  const damage = lot.listing?.damageLevel ?? null;
  const inspection = lot.listing?.inspectionResult ?? null;
  const flags = lot.listing?.conditionFlags ?? [];
  const hasAnyTag = Boolean(damage) || Boolean(inspection) || flags.length > 0;

  return (
    <div className="grid gap-1.5">
      <p className="text-body font-medium text-foreground">
        {lot.mileageKm !== null ? formatKm(lot.mileageKm) : "Km não informada"}
        {lot.manufactureYear !== null && lot.manufactureYear !== lot.modelYear
          ? ` · fab. ${lot.manufactureYear}/${lot.modelYear}`
          : ""}
      </p>
      {lot.vehicleVersion ? <p className="text-caption text-muted">{lot.vehicleVersion}</p> : null}
      <div className="flex flex-wrap gap-1">
        {damage ? <Badge variant={DAMAGE_VARIANTS[damage]}>{DAMAGE_LABELS[damage]}</Badge> : null}
        {inspection ? <Badge variant={INSPECTION_VARIANTS[inspection]}>{INSPECTION_LABELS[inspection]}</Badge> : null}
        {flags.map((flag) => (
          <Badge key={flag} variant="outline">
            {CONDITION_FLAG_LABELS[flag]}
          </Badge>
        ))}
        {lot.listing === null ? (
          <Badge variant="outline">Cadastro manual</Badge>
        ) : !hasAnyTag ? (
          <span className="text-caption text-muted">Sem avaria declarada</span>
        ) : null}
      </div>
    </div>
  );
}

function ClosingCell({ lot, now, isSoonest }: { lot: ComparableLotItem; now: Date; isSoonest: boolean }) {
  const endsAt = lot.listing?.endsAt ?? null;
  const live = endsAt ? formatLiveCountdown(endsAt, now) : null;
  const closing = endsAt ? formatClosingCountdown(endsAt, now) : null;
  const moreThan24h = endsAt !== null && endsAt.getTime() - now.getTime() > 24 * 3_600_000;

  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        {endsAt && live && closing ? (
          moreThan24h ? (
            <span className="text-body font-medium text-foreground">{closing.label}</span>
          ) : (
            <Badge variant={live.urgent ? "destructive" : live.ended ? "default" : "outline"}>{live.text}</Badge>
          )
        ) : (
          <span className="text-body font-medium text-foreground">{formatShortDateTime(lot.auction.startsAt)}</span>
        )}
        {isSoonest ? <Badge variant="primary">Fecha primeiro</Badge> : null}
      </div>
      <p className="text-caption text-muted">
        {endsAt ? `Fim do lote: ${formatShortDateTime(endsAt)}` : "Início do leilão (sem fim do lote)"}
      </p>
    </div>
  );
}

export function CompareVehicleRows({
  items,
  comparison,
  now,
  stickyLabelClass,
}: {
  items: readonly ComparableLotItem[];
  comparison: LotComparison;
  now: Date;
  stickyLabelClass: string;
}) {
  return (
    <>
      <TableRow>
        <th scope="row" className={cn(stickyLabelClass, "py-3 text-left text-caption font-medium text-muted")}>
          Veículo / km / condição
        </th>
        {items.map((lot) => (
          <TableCell key={lot.id} className="px-4 py-3 align-top">
            <VehicleConditionCell lot={lot} />
          </TableCell>
        ))}
      </TableRow>

      <TableRow>
        <th scope="row" className={cn(stickyLabelClass, "py-3 text-left text-caption font-medium text-muted")}>
          Encerramento
        </th>
        {items.map((lot) => (
          <TableCell key={lot.id} className="px-4 py-3 align-top">
            <ClosingCell lot={lot} now={now} isSoonest={comparison.highlights.soonestClosingIds.has(lot.id)} />
          </TableCell>
        ))}
      </TableRow>

      <TableRow>
        <th scope="row" className={cn(stickyLabelClass, "py-3 text-left text-caption font-medium text-muted")}>
          Lance atual
        </th>
        {items.map((lot) => (
          <TableCell key={lot.id} className="px-4 py-3 align-top">
            <div className="grid gap-1.5">
              <p className="text-body font-semibold text-foreground">
                {lot.currentBid !== null ? formatBRL(lot.currentBid) : "Sem lance observado"}
              </p>
              {lot.currentBid === null && lot.startingBid !== null ? (
                <p className="text-caption text-muted">Inicial: {formatBRL(lot.startingBid)}</p>
              ) : lot.currentBidObservedAt ? (
                <p className="text-caption text-muted">Observado em {formatShortDateTime(lot.currentBidObservedAt)}</p>
              ) : null}
              {lot.listing ? (
                <div>
                  <RefreshLotBidButton lotId={lot.id} label="Atualizar" />
                </div>
              ) : null}
            </div>
          </TableCell>
        ))}
      </TableRow>
    </>
  );
}
