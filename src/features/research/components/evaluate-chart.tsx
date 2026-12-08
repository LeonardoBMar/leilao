"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { type ContinuousAxis, ScatterPlot } from "@/components/charts/scatter-plot";
import { Button, SegmentedControl } from "@/components/ui";
import { cents } from "@/domain/money";
import { niceTicks } from "@/lib/charts";
import { formatCompactBRL, formatDate, formatShortMonth } from "@/lib/format";

import { salesLabel } from "../labels";
import { useResearchTransition } from "./research-shell";

/** Venda do recorte para o gráfico: tudo serializável, para atravessar a fronteira servidor→cliente. */
export type EvaluateChartSale = {
  id: string;
  url: string;
  label: string;
  year: number | null;
  /** Fim do leilão em ms. */
  endsAt: number;
  /** Lance final em centavos. */
  bid: number;
  excluded: boolean;
  /** URL que tira ou volta esta venda para a conta. */
  toggleHref: Route;
};

/** Lote aberto do recorte: o lance atual, que ainda sobe. */
export type EvaluateChartOpen = {
  id: string;
  url: string;
  label: string;
  year: number | null;
  endsAt: number | null;
  /** Lance atual em centavos. */
  bid: number;
};

/** Lote do usuário quando aberto por `?lote=<id>`: limite máximo e/ou lance atual como referência no gráfico. */
export type EvaluateChartLotTarget = {
  label: string;
  maxBid: number | null;
  currentBid: number | null;
  year: number | null;
  endsAt: number | null;
};

type XAxis = "year" | "date";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Eixo de datas com uma marca no começo de cada mês. */
function dateAxis(times: readonly number[]): ContinuousAxis {
  const first = Math.min(...times);
  const last = Math.max(...times);
  const ticks: { value: number; label: string }[] = [];
  const cursor = new Date(first);
  cursor.setUTCDate(1);
  cursor.setUTCHours(0, 0, 0, 0);
  cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  while (cursor.getTime() <= last) {
    ticks.push({ value: cursor.getTime(), label: formatShortMonth(cursor) });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  // Quando todas as vendas caem no mesmo mês calendário, gera marcas nas pontas (e meio) para o eixo não ficar vazio.
  if (ticks.length === 0) {
    ticks.push({ value: first, label: formatDate(new Date(first)) });
    if (last - first >= 4 * DAY_MS) {
      const mid = Math.round((first + last) / 2);
      ticks.push({ value: mid, label: formatDate(new Date(mid)) });
    }
    if (last > first) {
      ticks.push({ value: last, label: formatDate(new Date(last)) });
    }
  }
  return { domain: [first - 2 * DAY_MS, last + 2 * DAY_MS], ticks };
}

/**
 * Vendas e lotes abertos do recorte (docs/PLANO-MERCADO.md §5.2): vendidos em ponto cheio (excluídos mais claros),
 * abertos em ponto vazado com um traço até a mediana, e a faixa típica sombreada. No eixo da data, a tendência aparece
 * sem bloco próprio. A lista de comparáveis e a tabela de lotes abertos dizem o mesmo em texto.
 */
export function EvaluateChart({
  sales,
  open,
  band,
  lotTarget = null,
  subject,
}: {
  sales: readonly EvaluateChartSale[];
  open: readonly EvaluateChartOpen[];
  band: { low: number; median: number; high: number } | null;
  lotTarget?: EvaluateChartLotTarget | null;
  subject: string;
}) {
  const router = useRouter();
  const { isPending, startTransition } = useResearchTransition();
  const [pendingSaleId, setPendingSaleId] = useState<string | null>(null);
  const [axis, setAxis] = useState<XAxis>("year");
  const xOf = (item: { year: number | null; endsAt: number | null }) => (axis === "year" ? item.year : item.endsAt);
  const { points, hasTargetPoint } = buildEvaluatePoints({
    sales,
    open,
    band,
    lotTarget,
    xOf,
    isPending,
    pendingSaleId,
    onToggleSale: (sale) => {
      setPendingSaleId(sale.id);
      startTransition(() => {
        router.push(sale.toggleHref, { scroll: false });
      });
    },
  });
  const yMax = Math.max(0, band?.high ?? 0, lotTarget?.maxBid ?? 0, ...points.map(({ y }) => y));
  const yTicks = niceTicks(yMax).map((value) => ({ value, label: formatCompactBRL(cents(value)) }));
  const xs = points.map(({ x }) => x);
  const xValues =
    axis === "year" && xs.length > 0
      ? Array.from({ length: Math.max(...xs) - Math.min(...xs) + 1 }, (_, i) => Math.min(...xs) + i)
      : [];
  const missing = sales.length + open.length - (points.length - (hasTargetPoint ? 1 : 0));
  const hasExcluded = sales.some((sale) => sale.excluded);
  const limitReference =
    lotTarget?.maxBid == null
      ? undefined
      : { value: lotTarget.maxBid, label: `seu limite · ${formatCompactBRL(cents(lotTarget.maxBid))}` };

  return (
    <div className="grid gap-4">
      <SegmentedControl<XAxis>
        label="Eixo horizontal"
        value={axis}
        options={[
          { value: "year", label: "Ano-modelo" },
          { value: "date", label: "Data" },
        ]}
        onValueChange={setAxis}
        className="sm:w-64"
      />
      {points.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-body text-muted">Nenhuma venda tem {axis === "year" ? "ano-modelo" : "data"} informado.</p>
          <Button variant="secondary" size="sm" onClick={() => setAxis(axis === "year" ? "date" : "year")}>
            {axis === "year" ? "Ver por data" : "Ver por ano-modelo"}
          </Button>
        </div>
      ) : (
        <ScatterPlot
          tableAnchorId={open.length > 0 ? "abertos" : "comparaveis"}
          tableAnchorLabel={open.length > 0 ? "Ir para os lotes abertos" : "Ir para as vendas do recorte"}
          secondaryAnchor={open.length > 0 ? { id: "comparaveis", label: "Ir para as vendas do recorte" } : undefined}
          ariaLabel={buildChartAriaLabel({
            subject,
            axis,
            salesCount: sales.length,
            openCount: open.length,
            band,
            limitLabel: limitReference?.label,
          })}
          xValues={xValues}
          xAxis={axis === "date" ? dateAxis(xs) : undefined}
          yDomain={[0, yTicks.at(-1)?.value ?? 1]}
          yTicks={yTicks}
          reference={limitReference}
          band={band === null ? undefined : { low: band.low, high: band.high, label: "faixa típica" }}
          points={points}
        />
      )}
      <EvaluateChartLegend
        hasExcluded={hasExcluded}
        openCount={open.length}
        hasTargetPoint={hasTargetPoint}
        hasLimitReference={Boolean(limitReference)}
        hasBand={Boolean(band)}
        missing={missing}
        axis={axis}
      />
    </div>
  );
}

function buildEvaluatePoints({
  sales,
  open,
  band,
  lotTarget,
  xOf,
  isPending,
  pendingSaleId,
  onToggleSale,
}: {
  sales: readonly EvaluateChartSale[];
  open: readonly EvaluateChartOpen[];
  band: { low: number; median: number; high: number } | null;
  lotTarget: EvaluateChartLotTarget | null;
  xOf: (item: { year: number | null; endsAt: number | null }) => number | null;
  isPending: boolean;
  pendingSaleId: string | null;
  onToggleSale: (sale: EvaluateChartSale) => void;
}) {
  const targetX = lotTarget !== null && lotTarget.currentBid !== null ? xOf(lotTarget) : null;
  const targetPoint =
    lotTarget !== null && lotTarget.currentBid !== null && targetX !== null
      ? {
          key: "lote-alvo",
          x: targetX,
          y: lotTarget.currentBid,
          title: `${lotTarget.label} · lance atual ${formatCompactBRL(cents(lotTarget.currentBid))}`,
          selected: true,
          guideTo: band?.median,
        }
      : null;

  const salePoints = sales.flatMap((sale) => {
    const x = xOf(sale);
    if (x === null) return [];
    return [
      {
        key: sale.id,
        x,
        y: sale.bid,
        title: `${sale.label}${sale.excluded ? " · fora da conta" : ""}`,
        href: sale.url,
        muted: sale.excluded,
        action: {
          label: sale.excluded ? "Voltar para a conta" : "Tirar da conta",
          pending: isPending && pendingSaleId === sale.id,
          onClick: () => onToggleSale(sale),
        },
      },
    ];
  });

  const openPoints = open.flatMap((listing) => {
    const x = xOf(listing);
    if (x === null) return [];
    return [
      {
        key: `aberto-${listing.id}`,
        x,
        y: listing.bid,
        title: `${listing.label} · aberto`,
        href: listing.url,
        hollow: true,
        guideTo: band?.median,
      },
    ];
  });

  return {
    points: [...salePoints, ...openPoints, ...(targetPoint === null ? [] : [targetPoint])],
    hasTargetPoint: targetPoint !== null,
  };
}

function buildChartAriaLabel({
  subject,
  axis,
  salesCount,
  openCount,
  band,
  limitLabel,
}: {
  subject: string;
  axis: XAxis;
  salesCount: number;
  openCount: number;
  band: { low: number; median: number; high: number } | null;
  limitLabel: string | undefined;
}) {
  const axisText = axis === "year" ? "ano-modelo" : "data";
  const openText = openCount > 0 ? ` e ${openCount} ${openCount === 1 ? "lote aberto" : "lotes abertos"}` : "";
  const bandText = band
    ? `; faixa típica de ${formatCompactBRL(cents(band.low))} a ${formatCompactBRL(cents(band.high))}`
    : "";
  const limitText = limitLabel ? `; ${limitLabel}` : "";
  return `Lances finais do ${subject} por ${axisText}: ${salesLabel(salesCount)}${openText}${bandText}${limitText}.`;
}

function EvaluateChartLegend({
  hasExcluded,
  openCount,
  hasTargetPoint,
  hasLimitReference,
  hasBand,
  missing,
  axis,
}: {
  hasExcluded: boolean;
  openCount: number;
  hasTargetPoint: boolean;
  hasLimitReference: boolean;
  hasBand: boolean;
  missing: number;
  axis: XAxis;
}) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted">
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-data-3" /> vendido
      </li>
      {hasExcluded ? (
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full bg-surface ring-1 ring-border-strong" /> fora da conta
        </li>
      ) : null}
      {openCount > 0 ? (
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-surface ring-2 ring-foreground" /> aberto: lance
          atual, com traço até a mediana
        </li>
      ) : null}
      {hasTargetPoint ? (
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-data-5 ring-2 ring-foreground" /> lote em
          comparação
        </li>
      ) : null}
      {hasLimitReference ? (
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="w-4 border-t border-dashed border-border-strong" /> seu limite
        </li>
      ) : null}
      {hasBand ? (
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2.5 w-4 rounded-sm bg-data-1" /> faixa típica
        </li>
      ) : null}
      {missing > 0 ? (
        <li>
          {missing} sem {axis === "year" ? "ano-modelo" : "data"} fora do gráfico
        </li>
      ) : null}
    </ul>
  );
}
