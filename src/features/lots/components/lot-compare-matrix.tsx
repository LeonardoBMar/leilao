"use client";

import { ExternalLink, X } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState } from "react";

import {
  Badge,
  Button,
  ButtonLink,
  Card,
  CurrencyInput,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui";
import { formatLiveCountdown } from "@/domain/lots/auction-day";
import { buildLotComparison, MIN_COMPARE_LOTS } from "@/domain/lots/compare";
import { cents, parseBRL } from "@/domain/money";
import { formatBRL, formatClosingCountdown, formatDecimal, formatKm, formatShortDateTime } from "@/lib/format";
import {
  CONDITION_FLAG_LABELS,
  DAMAGE_LABELS,
  DAMAGE_VARIANTS,
  INSPECTION_LABELS,
  INSPECTION_VARIANTS,
  LIMIT_FIT_LABELS,
  LIMIT_FIT_VARIANTS,
  priceEvidenceLabel,
} from "@/lib/listing-labels";
import { cn } from "@/lib/utils";

import { compareLotsHref } from "../schemas";
import type { ComparableLotItem } from "../types";
import { RefreshLotBidButton } from "./refresh-lot-bid-button";

const STICKY_LABEL_CLASS = "sticky left-0 z-10 w-44 min-w-44 border-r border-border bg-surface align-top ps-4 pe-3";

/**
 * Matriz comparativa lado a lado para decisão de alocação de capital entre 2 e 4 lotes (D-103).
 */
export function LotCompareMatrix({
  items,
  initialNowIso,
}: {
  items: readonly ComparableLotItem[];
  initialNowIso: string;
}) {
  const [budgetText, setBudgetText] = useState("");
  const [nowMs, setNowMs] = useState(() => new Date(initialNowIso).getTime());

  const parsedBudget = budgetText.trim() ? parseBRL(budgetText) : null;
  const budgetCents = parsedBudget !== null && parsedBudget > 0 ? parsedBudget : null;

  const hasUrgentClosing = items.some((lot) => {
    const endsAt = lot.listing?.endsAt;
    if (!endsAt) return false;
    const diff = endsAt.getTime() - nowMs;
    return diff > 0 && diff < 3_600_000;
  });

  useEffect(() => {
    const hasOpenListing = items.some((lot) => lot.listing?.isOpen && lot.listing.endsAt !== null);
    if (!hasOpenListing) return;
    const intervalMs = hasUrgentClosing ? 1000 : 30_000;
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [hasUrgentClosing, items]);

  const now = new Date(nowMs);
  const comparison = buildLotComparison(
    items.map((lot) => ({
      id: lot.id,
      currentBid: lot.currentBid,
      fixedLimit: lot.fixedAnalysis
        ? lot.fixedAnalysis.isViable && lot.fixedAnalysis.maxBid !== null
          ? { isViable: true, maxBid: lot.fixedAnalysis.maxBid }
          : { isViable: false }
        : null,
      totalAtMaxBid: lot.fixedAnalysis?.totalAtMaxBid ?? null,
      marginAtMaxBid: lot.fixedAnalysis?.marginAtMaxBid ?? null,
      expectedHoldDays: lot.fixedAnalysis?.expectedHoldDays ?? null,
      price: lot.price,
      diligence: lot.diligence,
      endsAt: lot.listing?.endsAt ?? null,
    })),
    { now, budgetCents },
  );

  const showTotalRoiHighlight = comparison.highlights.bestMonthlyRoiIds.size === 0;
  const knownCapitalCount = items.filter((lot) => lot.fixedAnalysis?.totalAtMaxBid != null).length;

  return (
    <div className="grid gap-4">
      <Card variant="summary" className="flex flex-wrap items-end justify-between gap-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <CurrencyInput
            label="Capital disponível (opcional)"
            placeholder="50.000,00"
            value={budgetText}
            onChange={(event) => setBudgetText(event.target.value)}
            containerClassName="w-56"
            helperText="Destaca quais lotes cabem no orçamento no teto do limite."
          />
          {budgetText.trim().length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mb-6"
              onClick={() => setBudgetText("")}
              aria-label="Limpar capital disponível"
            >
              Limpar
            </Button>
          ) : null}
        </div>
        {budgetCents !== null ? (
          <p className="text-body font-medium text-foreground tabular-nums">
            {knownCapitalCount === 0
              ? "Nenhum lote possui análise fixada com capital total calculado."
              : `${comparison.fitsBudgetCount ?? 0} de ${knownCapitalCount} ${
                  knownCapitalCount === 1 ? "lote cabe" : "lotes cabem"
                } em ${formatBRL(budgetCents)}.`}
          </p>
        ) : null}
      </Card>

      <Card className="overflow-hidden">
        <Table regionLabel="Comparação lado a lado de lotes candidatos">
          <TableHeader>
            <TableRow className="bg-surface-subtle/60">
              <TableHead scope="col" className={cn(STICKY_LABEL_CLASS, "bg-surface-subtle/90 py-3 font-semibold")}>
                Critério
              </TableHead>
              {items.map((lot) => {
                const remainingIds = items.filter((entry) => entry.id !== lot.id).map((entry) => entry.id);
                const canRemove = remainingIds.length >= MIN_COMPARE_LOTS;
                return (
                  <TableHead key={lot.id} scope="col" className="min-w-60 px-4 py-3 align-top whitespace-normal">
                    <div className="flex items-start justify-between gap-2">
                      <div className="grid min-w-0 gap-0.5">
                        <span className="font-mono text-caption text-muted">#{lot.lotNumber}</span>
                        <Link
                          href={`/lotes/${lot.id}`}
                          className="text-body font-semibold text-foreground hover:underline"
                        >
                          {lot.brand} {lot.model} {lot.modelYear}
                        </Link>
                        <span className="truncate text-caption font-normal text-muted">
                          {lot.auction.name}
                          {lot.listing ? ` · ${lot.listing.sourceName}` : ""}
                        </span>
                      </div>
                      {canRemove ? (
                        <ButtonLink
                          href={compareLotsHref(remainingIds)}
                          variant="ghost"
                          size="sm"
                          aria-label={`Remover lote ${lot.lotNumber} da comparação`}
                          title="Remover da comparação"
                          className="size-7 shrink-0 px-0"
                        >
                          <X aria-hidden="true" className="size-3.5" />
                        </ButtonLink>
                      ) : null}
                    </div>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>

          <TableBody>
            <TableRow>
              <th scope="row" className={cn(STICKY_LABEL_CLASS, "py-3 text-left text-caption font-medium text-muted")}>
                Veículo / km / condição
              </th>
              {items.map((lot) => {
                const damage = lot.listing?.damageLevel ?? null;
                const inspection = lot.listing?.inspectionResult ?? null;
                const flags = lot.listing?.conditionFlags ?? [];
                return (
                  <TableCell key={lot.id} className="px-4 py-3 align-top">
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
                        {inspection ? (
                          <Badge variant={INSPECTION_VARIANTS[inspection]}>{INSPECTION_LABELS[inspection]}</Badge>
                        ) : null}
                        {flags.map((flag) => (
                          <Badge key={flag} variant="outline">
                            {CONDITION_FLAG_LABELS[flag]}
                          </Badge>
                        ))}
                        {lot.listing === null ? (
                          <Badge variant="outline">Cadastro manual</Badge>
                        ) : !damage && !inspection && flags.length === 0 ? (
                          <span className="text-caption text-muted">Sem avaria declarada</span>
                        ) : null}
                      </div>
                    </div>
                  </TableCell>
                );
              })}
            </TableRow>

            <TableRow>
              <th scope="row" className={cn(STICKY_LABEL_CLASS, "py-3 text-left text-caption font-medium text-muted")}>
                Encerramento
              </th>
              {items.map((lot) => {
                const endsAt = lot.listing?.endsAt ?? null;
                const isSoonest = comparison.highlights.soonestClosingIds.has(lot.id);
                const live = endsAt ? formatLiveCountdown(endsAt, now) : null;
                const closing = endsAt ? formatClosingCountdown(endsAt, now) : null;
                const moreThan24h = endsAt !== null && endsAt.getTime() - now.getTime() > 24 * 3_600_000;
                return (
                  <TableCell key={lot.id} className="px-4 py-3 align-top">
                    <div className="grid gap-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {endsAt && live && closing ? (
                          moreThan24h ? (
                            <span className="text-body font-medium text-foreground">{closing.label}</span>
                          ) : (
                            <Badge variant={live.urgent ? "destructive" : live.ended ? "default" : "outline"}>
                              {live.text}
                            </Badge>
                          )
                        ) : (
                          <span className="text-body font-medium text-foreground">
                            {formatShortDateTime(lot.auction.startsAt)}
                          </span>
                        )}
                        {isSoonest ? <Badge variant="primary">Fecha primeiro</Badge> : null}
                      </div>
                      <p className="text-caption text-muted">
                        {endsAt ? `Fim do lote: ${formatShortDateTime(endsAt)}` : "Início do leilão (sem fim do lote)"}
                      </p>
                    </div>
                  </TableCell>
                );
              })}
            </TableRow>

            <TableRow>
              <th scope="row" className={cn(STICKY_LABEL_CLASS, "py-3 text-left text-caption font-medium text-muted")}>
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
                      <p className="text-caption text-muted">
                        Observado em {formatShortDateTime(lot.currentBidObservedAt)}
                      </p>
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

            <TableRow>
              <th scope="row" className={cn(STICKY_LABEL_CLASS, "py-3 text-left text-caption font-medium text-muted")}>
                Limite fixado
              </th>
              {items.map((lot) => {
                const fixed = lot.fixedAnalysis;
                return (
                  <TableCell key={lot.id} className="px-4 py-3 align-top">
                    {fixed ? (
                      fixed.isViable && fixed.maxBid !== null ? (
                        <div className="grid gap-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-body font-semibold text-foreground">{formatBRL(fixed.maxBid)}</span>
                            <Badge variant="outline">v{fixed.version}</Badge>
                          </div>
                          {fixed.marketValue !== null ? (
                            <p className="text-caption text-muted">Revenda est.: {formatBRL(fixed.marketValue)}</p>
                          ) : null}
                        </div>
                      ) : (
                        <div className="grid gap-1">
                          <Badge variant="destructive">Inviável (v{fixed.version})</Badge>
                          <p className="text-caption text-muted">Custos não deixam a margem desejada.</p>
                        </div>
                      )
                    ) : lot.openDraftId ? (
                      <div className="grid gap-1">
                        <span className="text-body text-muted">Rascunho em aberto</span>
                        <Link
                          href={`/analise/${lot.openDraftId}`}
                          className="text-caption font-medium text-accent hover:underline"
                        >
                          Concluir e fixar análise
                        </Link>
                      </div>
                    ) : (
                      <div className="grid gap-1">
                        <span className="text-body text-muted">Sem análise fixada</span>
                        <Link
                          href={`/lotes/${lot.id}`}
                          className="text-caption font-medium text-accent hover:underline"
                        >
                          Abrir ficha para analisar
                        </Link>
                      </div>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>

            <TableRow>
              <th scope="row" className={cn(STICKY_LABEL_CLASS, "py-3 text-left text-caption font-medium text-muted")}>
                Folga até o limite
              </th>
              {items.map((lot) => {
                const metric = comparison.items.get(lot.id);
                const room = metric?.room ?? null;
                const isBest = comparison.highlights.bestRoomIds.has(lot.id);
                return (
                  <TableCell key={lot.id} className="px-4 py-3 align-top">
                    {room !== null ? (
                      <div className="grid gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              "text-body font-semibold",
                              room > 0 ? "text-success" : room === 0 ? "text-warning" : "text-error",
                            )}
                          >
                            {room > 0
                              ? `Folga ${formatBRL(room)}`
                              : room === 0
                                ? "No limite"
                                : `Acima ${formatBRL(cents(Math.abs(room)))}`}
                          </span>
                          {isBest ? <Badge variant="success">Maior folga</Badge> : null}
                        </div>
                      </div>
                    ) : (
                      <span className="text-caption text-muted">
                        {metric?.limitComparison === "no_viable_bid"
                          ? "Sem lance viável"
                          : lot.fixedAnalysis
                            ? "Aguardando lance"
                            : "Requer análise fixada"}
                      </span>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>

            <TableRow>
              <th scope="row" className={cn(STICKY_LABEL_CLASS, "py-3 text-left text-caption font-medium text-muted")}>
                Preço provável
              </th>
              {items.map((lot) => {
                const price = lot.price;
                const fit = comparison.items.get(lot.id)?.limitFit ?? null;
                const evidence = price ? priceEvidenceLabel(price) : null;
                return (
                  <TableCell key={lot.id} className="px-4 py-3 align-top">
                    {price && price.kind !== "insufficient" ? (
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
                    ) : (
                      <span className="text-caption text-muted">
                        {lot.hasResult ? "Lote já encerrado com resultado" : "Sem base suficiente no catálogo"}
                      </span>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>

            <TableRow>
              <th scope="row" className={cn(STICKY_LABEL_CLASS, "py-3 text-left text-caption font-medium text-muted")}>
                Capital total exigido
              </th>
              {items.map((lot) => {
                const total = lot.fixedAnalysis?.totalAtMaxBid ?? null;
                const budgetGap = comparison.items.get(lot.id)?.budgetGap ?? null;
                const isLowest = comparison.highlights.lowestCapitalIds.has(lot.id);
                return (
                  <TableCell key={lot.id} className="px-4 py-3 align-top">
                    {total !== null ? (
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
                    ) : (
                      <span className="text-caption text-muted">Requer análise viável fixada</span>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>

            <TableRow>
              <th scope="row" className={cn(STICKY_LABEL_CLASS, "py-3 text-left text-caption font-medium text-muted")}>
                ROI mensalizado est.
              </th>
              {items.map((lot) => {
                const metrics = comparison.items.get(lot.id)?.returnMetrics ?? null;
                const holdDays = lot.fixedAnalysis?.expectedHoldDays ?? null;
                const isBestMonthly = comparison.highlights.bestMonthlyRoiIds.has(lot.id);
                const isBestTotal = showTotalRoiHighlight && comparison.highlights.bestTotalRoiIds.has(lot.id);
                return (
                  <TableCell key={lot.id} className="px-4 py-3 align-top">
                    {metrics ? (
                      <div className="grid gap-1">
                        {metrics.monthlyRoiRatio !== null ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={cn(
                                "text-body font-semibold",
                                metrics.monthlyRoiRatio > 0 ? "text-foreground" : "text-error",
                              )}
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
                    ) : (
                      <span className="text-caption text-muted">Requer análise viável fixada</span>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>

            <TableRow>
              <th scope="row" className={cn(STICKY_LABEL_CLASS, "py-3 text-left text-caption font-medium text-muted")}>
                Diligência pré-lance
              </th>
              {items.map((lot) => {
                const summary = comparison.items.get(lot.id)?.diligenceSummary;
                const isBest = comparison.highlights.bestDiligenceIds.has(lot.id);
                if (!summary) return <TableCell key={lot.id} />;
                return (
                  <TableCell key={lot.id} className="px-4 py-3 align-top">
                    <div className="grid gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-body font-semibold text-foreground">
                          {summary.completed}/{summary.total}
                        </span>
                        {summary.isComplete ? (
                          <Badge variant="success">Completa</Badge>
                        ) : summary.criticalPending.length === 0 ? (
                          <Badge variant="default">Críticos OK</Badge>
                        ) : (
                          <Badge variant="warning">
                            {summary.criticalPending.length}{" "}
                            {summary.criticalPending.length === 1 ? "crítico pendente" : "críticos pendentes"}
                          </Badge>
                        )}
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
              <th scope="row" className={cn(STICKY_LABEL_CLASS, "py-3 text-left text-caption font-medium text-muted")}>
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
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
