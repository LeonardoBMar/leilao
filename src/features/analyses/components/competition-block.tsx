"use client";

import Link from "next/link";
import { useState } from "react";

import type { ComparableLevel } from "@/domain/listings/estimates";
import type { Cents } from "@/domain/money";
import { limitPosition } from "@/domain/research/evaluate";
import type { LotMarketReference } from "@/features/research/types";
import { formatBRL, formatCompactBRL } from "@/lib/format";
import { cn } from "@/lib/utils";

import { limitPositionText } from "../labels";

/**
 * Concorrência (docs/PLANO-MERCADO.md §8, T3.3, D-99): quanto outros pagaram por veículos parecidos e onde o lance
 * máximo (e o lance simulado) fica entre eles. Quando há amostra mínima (n >= 5) para família ou versão FIPE, permite
 * alternar o recorte direto na barra lateral.
 */
export function CompetitionBlock({
  market,
  maxBid,
  bid,
  note,
  selectedLevel: controlledLevel,
  onSelectLevel,
}: {
  market: LotMarketReference;
  maxBid: Cents | null;
  bid: Cents | null;
  /** Linha sobre a época das vendas (análise fixada). */
  note?: string;
  selectedLevel?: ComparableLevel;
  onSelectLevel?: (level: ComparableLevel) => void;
}) {
  const [internalState, setInternalState] = useState<{ market: LotMarketReference; level: ComparableLevel }>({
    market,
    level: market.level,
  });
  const selectedLevel = controlledLevel ?? (internalState.market === market ? internalState.level : market.level);
  const handleSelect = (level: ComparableLevel) => {
    if (onSelectLevel) {
      onSelectLevel(level);
    } else {
      setInternalState({ market, level });
    }
  };
  const variants = market.variants && market.variants.length > 1 ? market.variants : null;
  const active = variants?.find((variant) => variant.level === selectedLevel) ?? market;

  const bids = active.sales.map((sale) => sale.finalBid);
  const atLimit = maxBid === null ? null : limitPosition(maxBid, bids);
  const atBid = bid === null || bid === maxBid ? null : limitPosition(bid, bids);
  const { band } = active;

  return (
    <section aria-labelledby="concorrencia" className="grid gap-2.5 border-t border-border-strong pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="concorrencia" className="text-label text-foreground">
          Concorrência
        </h2>
        <Link href={active.href} className="text-label text-accent hover:underline">
          Ver as vendas
        </Link>
      </div>
      {variants ? (
        <div role="group" aria-label="Recorte de comparáveis" className="flex flex-wrap gap-1.5">
          {variants.map((variant) => {
            const isActive = variant.level === active.level;
            return (
              <button
                key={variant.level}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleSelect(variant.level)}
                className={cn(
                  "rounded-md border px-2 py-1 text-caption tabular-nums transition-colors",
                  isActive
                    ? "border-primary bg-primary text-surface"
                    : "border-border bg-surface text-foreground-secondary hover:bg-surface-subtle",
                )}
              >
                {variant.label} ({variant.sales.length})
              </button>
            );
          })}
        </div>
      ) : null}
      {bids.length === 0 ? (
        <p className="text-body text-muted">Nenhuma venda parecida no catálogo ainda.</p>
      ) : (
        <div className="grid gap-1.5 text-body text-foreground-secondary tabular-nums" aria-live="polite">
          <p>
            {band === null
              ? `Só ${bids.length === 1 ? "1 venda parecida" : `${bids.length} vendas parecidas`}: pouco para uma faixa.`
              : `Faixa típica de arremate: ${formatCompactBRL(band.low)} a ${formatCompactBRL(band.high)}, mediana ${formatCompactBRL(band.median)}.`}
          </p>
          {atLimit === null || maxBid === null ? null : (
            <p>
              Seu lance máximo de <span className="text-foreground">{formatBRL(maxBid)}</span>{" "}
              {limitPositionText(atLimit)}.
            </p>
          )}
          {atBid === null || bid === null ? null : (
            <p>
              O lance simulado de <span className="text-foreground">{formatBRL(bid)}</span> {limitPositionText(atBid)}.
            </p>
          )}
        </div>
      )}
      <p className="text-caption text-muted">
        {active.scope}. {note ?? "Quanto outros pagaram; não muda o lance máximo, que vem do valor de venda."}
      </p>
    </section>
  );
}
