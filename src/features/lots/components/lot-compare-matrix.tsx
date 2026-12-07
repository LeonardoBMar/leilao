"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { ButtonLink, Card, Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui";
import { buildLotComparison, MIN_COMPARE_LOTS } from "@/domain/lots/compare";
import { parseBRL } from "@/domain/money";
import { cn } from "@/lib/utils";

import { compareLotsHref } from "../schemas";
import type { ComparableLotItem } from "../types";
import { CompareBudgetCard } from "./compare/compare-budget-card";
import { CompareDiligenceRows } from "./compare/compare-diligence-rows";
import { CompareFinancialRows } from "./compare/compare-financial-rows";
import { CompareVehicleRows } from "./compare/compare-vehicle-rows";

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
      <CompareBudgetCard
        budgetText={budgetText}
        onBudgetTextChange={setBudgetText}
        budgetCents={budgetCents}
        knownCapitalCount={knownCapitalCount}
        fitsBudgetCount={comparison.fitsBudgetCount}
      />

      <Card className="overflow-hidden">
        <Table regionLabel="Comparação lado a lado de lotes candidatos">
          <TableHeader>
            <TableRow className="bg-surface-subtle/60">
              <TableHead scope="col" className={cn(STICKY_LABEL_CLASS, "bg-surface-subtle/90 py-3 font-semibold")}>
                Critério
              </TableHead>
              {items.map((lot) => {
                const remainingIds = items.filter((entry) => entry.id !== lot.id).map((entry) => entry.id);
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
                      {remainingIds.length >= MIN_COMPARE_LOTS ? (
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
            <CompareVehicleRows items={items} comparison={comparison} now={now} stickyLabelClass={STICKY_LABEL_CLASS} />
            <CompareFinancialRows
              items={items}
              comparison={comparison}
              showTotalRoiHighlight={showTotalRoiHighlight}
              stickyLabelClass={STICKY_LABEL_CLASS}
            />
            <CompareDiligenceRows items={items} comparison={comparison} stickyLabelClass={STICKY_LABEL_CLASS} />
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
