"use client";

import { ExternalLink } from "lucide-react";
import type { Route } from "next";

import { Badge, ButtonLink, TableCell, TableRow } from "@/components/ui";
import type { buildLotComparison } from "@/domain/lots/compare";
import { cn } from "@/lib/utils";

import type { ComparableLotItem } from "../../types";

type LotComparison = ReturnType<typeof buildLotComparison>;

function DiligenceStatusBadge({
  isComplete,
  criticalPendingCount,
}: {
  isComplete: boolean;
  criticalPendingCount: number;
}) {
  if (isComplete) return <Badge variant="success">Completa</Badge>;
  if (criticalPendingCount === 0) return <Badge variant="default">Críticos OK</Badge>;
  return (
    <Badge variant="warning">
      {criticalPendingCount} {criticalPendingCount === 1 ? "crítico pendente" : "críticos pendentes"}
    </Badge>
  );
}

export function CompareDiligenceRows({
  items,
  comparison,
  stickyLabelClass,
}: {
  items: readonly ComparableLotItem[];
  comparison: LotComparison;
  stickyLabelClass: string;
}) {
  return (
    <>
      <TableRow>
        <th scope="row" className={cn(stickyLabelClass, "py-3 text-left text-caption font-medium text-muted")}>
          Diligência pré-lance
        </th>
        {items.map((lot) => {
          const summary = comparison.items.get(lot.id)?.diligenceSummary;
          if (!summary) return <TableCell key={lot.id} />;
          const isBest = comparison.highlights.bestDiligenceIds.has(lot.id);
          return (
            <TableCell key={lot.id} className="px-4 py-3 align-top">
              <div className="grid gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-body font-semibold text-foreground">
                    {summary.completed}/{summary.total}
                  </span>
                  <DiligenceStatusBadge
                    isComplete={summary.isComplete}
                    criticalPendingCount={summary.criticalPending.length}
                  />
                  {isBest && !summary.isComplete ? <Badge variant="outline">Mais avançada</Badge> : null}
                </div>
                {summary.criticalPending.length > 0 ? (
                  <ul className="grid gap-0.5 text-caption text-muted">
                    {summary.criticalPending.map((item) => (
                      <li key={item.key} className="truncate" title={item.label}>
                        · {item.label}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {lot.noticeCriticalCount > 0 ? (
                  <p className="text-caption font-medium text-error">
                    {lot.noticeCriticalCount}{" "}
                    {lot.noticeCriticalCount === 1 ? "alerta crítico no edital" : "alertas críticos no edital"}
                  </p>
                ) : null}
              </div>
            </TableCell>
          );
        })}
      </TableRow>

      <TableRow>
        <th scope="row" className={cn(stickyLabelClass, "py-3 text-left text-caption font-medium text-muted")}>
          Ações
        </th>
        {items.map((lot) => {
          const analysisId = lot.openDraftId ?? lot.fixedAnalysis?.id ?? null;
          const externalHref = lot.lotUrl ?? lot.listing?.url ?? null;
          return (
            <TableCell key={lot.id} className="px-4 py-3 align-top">
              <div className="flex flex-wrap gap-2">
                <ButtonLink href={`/lotes/${lot.id}`} variant="secondary" size="sm">
                  Ver ficha
                </ButtonLink>
                {analysisId ? (
                  <ButtonLink href={`/analise/${analysisId}` as Route} variant="ghost" size="sm">
                    {lot.openDraftId ? "Rascunho" : `Análise v${lot.fixedAnalysis?.version ?? ""}`}
                  </ButtonLink>
                ) : null}
                {externalHref ? (
                  <a
                    href={externalHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-label font-medium text-surface transition-colors hover:bg-primary-hover"
                  >
                    Pregão
                    <ExternalLink aria-hidden="true" className="size-3.5" />
                  </a>
                ) : null}
              </div>
            </TableCell>
          );
        })}
      </TableRow>
    </>
  );
}
