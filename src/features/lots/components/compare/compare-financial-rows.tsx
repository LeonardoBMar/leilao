"use client";

import Link from "next/link";

import { Badge, TableCell, TableRow } from "@/components/ui";
import type { buildLotComparison } from "@/domain/lots/compare";
import { cents } from "@/domain/money";
import { formatBRL, formatDecimal } from "@/lib/format";
import { LIMIT_FIT_LABELS, LIMIT_FIT_VARIANTS, priceEvidenceLabel } from "@/lib/listing-labels";
import { cn } from "@/lib/utils";

import type { ComparableLotItem } from "../../types";

type LotComparison = ReturnType<typeof buildLotComparison>;

function FixedLimitCell({ lot }: { lot: ComparableLotItem }) {
  const fixed = lot.fixedAnalysis;
  if (fixed) {
    if (fixed.isViable && fixed.maxBid !== null) {
      return (
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-body font-semibold text-foreground">{formatBRL(fixed.maxBid)}</span>
            <Badge variant="outline">v{fixed.version}</Badge>
          </div>
          {fixed.marketValue !== null ? (
            <p className="text-caption text-muted">Revenda est.: {formatBRL(fixed.marketValue)}</p>
          ) : null}
        </div>
      );
    }
    return (
      <div className="grid gap-1">
        <Badge variant="destructive">Inviável (v{fixed.version})</Badge>
        <p className="text-caption text-muted">Custos não deixam a margem desejada.</p>
      </div>
    );
  }
  if (lot.openDraftId) {
    return (
      <div className="grid gap-1">
        <span className="text-body text-muted">Rascunho em aberto</span>
        <Link href={`/analise/${lot.openDraftId}`} className="text-caption font-medium text-accent hover:underline">
          Concluir e fixar análise
        </Link>
      </div>
    );
  }
  return (
    <div className="grid gap-1">
      <span className="text-body text-muted">Sem análise fixada</span>
      <Link href={`/lotes/${lot.id}`} className="text-caption font-medium text-accent hover:underline">
        Abrir ficha para analisar
      </Link>
    </div>
  );
}

function RoomCell({ lot, comparison }: { lot: ComparableLotItem; comparison: LotComparison }) {
  const metric = comparison.items.get(lot.id);
  const room = metric?.room ?? null;
  if (room === null) {
    return (
      <span className="text-caption text-muted">
        {metric?.limitComparison === "no_viable_bid"
          ? "Sem lance viável"
          : lot.fixedAnalysis
            ? "Aguardando lance"
            : "Requer análise fixada"}
      </span>
    );
  }
  const isBest = comparison.highlights.bestRoomIds.has(lot.id);
  const label =
    room > 0 ? `Folga ${formatBRL(room)}` : room === 0 ? "No limite" : `Acima ${formatBRL(cents(Math.abs(room)))}`;
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={cn(
            "text-body font-semibold",
            room > 0 ? "text-success" : room === 0 ? "text-warning" : "text-error",
          )}
        >
          {label}
        </span>
        {isBest ? <Badge variant="success">Maior folga</Badge> : null}
      </div>
    </div>
  );
}

function ProbablePriceCell({ lot, comparison }: { lot: ComparableLotItem; comparison: LotComparison }) {
  const price = lot.price;
  if (!price || price.kind === "insufficient") {
    return (
      <span className="text-caption text-muted">
        {lot.hasResult ? "Lote já encerrado com resultado" : "Sem base suficiente no catálogo"}
      </span>
    );
  }
  const fit = comparison.items.get(lot.id)?.limitFit ?? null;
  const evidence = priceEvidenceLabel(price);
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-body font-semibold text-foreground">{formatBRL(price.median)}</span>
        {fit ? <Badge variant={LIMIT_FIT_VARIANTS[fit]}>{LIMIT_FIT_LABELS[fit]}</Badge> : null}
      </div>
      <p className="text-caption text-muted">
        Faixa {formatBRL(price.low)} – {formatBRL(price.high)}
      </p>
      {evidence ? <p className="text-caption text-muted">{evidence}</p> : null}
    </div>
  );
}

function CapitalCell({ lot, comparison }: { lot: ComparableLotItem; comparison: LotComparison }) {
  const total = lot.fixedAnalysis?.totalAtMaxBid ?? null;
  if (total === null) {
    return <span className="text-caption text-muted">Requer análise viável fixada</span>;
  }
  const budgetGap = comparison.items.get(lot.id)?.budgetGap ?? null;
  const isLowest = comparison.highlights.lowestCapitalIds.has(lot.id);
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-body font-semibold text-foreground">{formatBRL(total)}</span>
        {isLowest ? <Badge variant="primary">Menor capital</Badge> : null}
      </div>
      {budgetGap !== null ? (
        <p className={cn("text-caption font-medium", budgetGap >= 0 ? "text-success" : "text-error")}>
          {budgetGap >= 0
            ? `Cabe no capital (sobra ${formatBRL(budgetGap)})`
            : `Excede em ${formatBRL(cents(Math.abs(budgetGap)))}`}
        </p>
      ) : (
        <p className="text-caption text-muted">Lance máximo + custos + reserva</p>
      )}
    </div>
  );
}

function ReturnMetricsCell({
  lot,
  comparison,
  showTotalRoiHighlight,
}: {
  lot: ComparableLotItem;
  comparison: LotComparison;
  showTotalRoiHighlight: boolean;
}) {
  const metrics = comparison.items.get(lot.id)?.returnMetrics ?? null;
  if (!metrics) {
    return <span className="text-caption text-muted">Requer análise viável fixada</span>;
  }
  const holdDays = lot.fixedAnalysis?.expectedHoldDays ?? null;
  const isBestMonthly = comparison.highlights.bestMonthlyRoiIds.has(lot.id);
  const isBestTotal = showTotalRoiHighlight && comparison.highlights.bestTotalRoiIds.has(lot.id);
  return (
    <div className="grid gap-1">
      {metrics.monthlyRoiRatio !== null ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn("text-body font-semibold", metrics.monthlyRoiRatio > 0 ? "text-foreground" : "text-error")}
          >
            {formatDecimal(metrics.monthlyRoiRatio * 100, 1)}% / mês
          </span>
          {isBestMonthly ? <Badge variant="success">Maior ROI/mês</Badge> : null}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-body font-semibold text-foreground">
            ROI total {formatDecimal(metrics.roiRatio * 100, 1)}%
          </span>
          {isBestTotal ? <Badge variant="success">Maior ROI</Badge> : null}
        </div>
      )}
      <p className="text-caption text-muted">
        {metrics.monthlyRoiRatio !== null && holdDays !== null && metrics.profitPerDay !== null
          ? `ROI ${formatDecimal(metrics.roiRatio * 100, 1)}% · giro ${holdDays}d · ${formatBRL(metrics.profitPerDay)}/dia`
          : "Informe o giro (dias) na análise para mensalizar"}
      </p>
    </div>
  );
}

export function CompareFinancialRows({
  items,
  comparison,
  showTotalRoiHighlight,
  stickyLabelClass,
}: {
  items: readonly ComparableLotItem[];
  comparison: LotComparison;
  showTotalRoiHighlight: boolean;
  stickyLabelClass: string;
}) {
  return (
    <>
      <TableRow>
        <th scope="row" className={cn(stickyLabelClass, "py-3 text-left text-caption font-medium text-muted")}>
          Limite fixado
        </th>
        {items.map((lot) => (
          <TableCell key={lot.id} className="px-4 py-3 align-top">
            <FixedLimitCell lot={lot} />
          </TableCell>
        ))}
      </TableRow>

      <TableRow>
        <th scope="row" className={cn(stickyLabelClass, "py-3 text-left text-caption font-medium text-muted")}>
          Folga até o limite
        </th>
        {items.map((lot) => (
          <TableCell key={lot.id} className="px-4 py-3 align-top">
            <RoomCell lot={lot} comparison={comparison} />
          </TableCell>
        ))}
      </TableRow>

      <TableRow>
        <th scope="row" className={cn(stickyLabelClass, "py-3 text-left text-caption font-medium text-muted")}>
          Preço provável
        </th>
        {items.map((lot) => (
          <TableCell key={lot.id} className="px-4 py-3 align-top">
            <ProbablePriceCell lot={lot} comparison={comparison} />
          </TableCell>
        ))}
      </TableRow>

      <TableRow>
        <th scope="row" className={cn(stickyLabelClass, "py-3 text-left text-caption font-medium text-muted")}>
          Capital total exigido
        </th>
        {items.map((lot) => (
          <TableCell key={lot.id} className="px-4 py-3 align-top">
            <CapitalCell lot={lot} comparison={comparison} />
          </TableCell>
        ))}
      </TableRow>

      <TableRow>
        <th scope="row" className={cn(stickyLabelClass, "py-3 text-left text-caption font-medium text-muted")}>
          ROI mensalizado est.
        </th>
        {items.map((lot) => (
          <TableCell key={lot.id} className="px-4 py-3 align-top">
            <ReturnMetricsCell lot={lot} comparison={comparison} showTotalRoiHighlight={showTotalRoiHighlight} />
          </TableCell>
        ))}
      </TableRow>
    </>
  );
}
