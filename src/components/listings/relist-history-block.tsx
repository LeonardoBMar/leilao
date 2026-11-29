import { ExternalLink, History } from "lucide-react";

import { Badge } from "@/components/ui";
import type { RelistHistory } from "@/domain/listings/relist";
import { formatDate } from "@/lib/format";
import {
  formatDaysAgo,
  formatRelistAppearanceSummary,
  formatRelistOutcomeText,
  RELIST_OUTCOME_VARIANTS,
  relistCountBadge,
  relistCountLabel,
} from "@/lib/relist-labels";
import { cn } from "@/lib/utils";

type RelistHistoryBlockProps = {
  history: RelistHistory | null | undefined;
  /**
   * - `compact`: bloco resumido para o cartão do catálogo (`ListingCard`).
   * - `inline`: linha única para o card compacto do dashboard (`CompactCard`).
   * - `detailed`: bloco completo com linha do tempo para gaveta rápida, ficha do lote, dossiê e análise.
   */
  variant?: "compact" | "inline" | "detailed";
  /** Nível de cabeçalho na variante `detailed` (`h2` em páginas após `h1`, `h3` dentro de gavetas). */
  headingAs?: "h2" | "h3";
  className?: string;
};

/** Bloco "Já apareceu antes" (D-102): reaparições anteriores prováveis do mesmo veículo na mesma fonte. */
export function RelistHistoryBlock({
  history,
  variant = "detailed",
  headingAs = "h3",
  className,
}: RelistHistoryBlockProps) {
  if (!history) return null;

  const { latest, count, appearances } = history;
  const badgeVariant = RELIST_OUTCOME_VARIANTS[latest.outcomeKind];
  const latestSummary = formatRelistAppearanceSummary(latest);

  if (variant === "inline") {
    return (
      <p className={cn("flex flex-wrap items-center gap-1.5 text-caption text-foreground-secondary", className)}>
        <History aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
        <span className="font-medium text-foreground">Já apareceu antes</span>
        <span aria-hidden="true" className="text-muted">
          ·
        </span>
        <span className="tabular-nums">{latestSummary}</span>
        {count > 1 ? <Badge variant={badgeVariant}>{relistCountBadge(count)}</Badge> : null}
      </p>
    );
  }

  if (variant === "compact") {
    return (
      <div
        role="note"
        aria-label="Histórico de reaparições"
        className={cn("grid gap-1 rounded-md border border-border bg-surface-subtle px-3 py-2", className)}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-caption font-semibold text-foreground">
            <History aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
            Já apareceu antes
          </span>
          <Badge variant={badgeVariant}>{relistCountBadge(count)}</Badge>
        </div>
        <p className="text-caption text-foreground-secondary tabular-nums">{latestSummary}</p>
      </div>
    );
  }

  const Heading = headingAs;

  return (
    <section
      aria-label="Histórico de reaparições do veículo"
      className={cn("grid gap-3 rounded-lg border border-border bg-surface-subtle p-4", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History aria-hidden="true" className="size-4 shrink-0 text-muted" />
          <Heading className="text-label font-semibold text-foreground">Já apareceu antes</Heading>
        </div>
        <Badge variant={badgeVariant}>{relistCountLabel(count)}</Badge>
      </div>

      <p className="text-body font-medium text-foreground tabular-nums">{latestSummary}</p>

      <ol className="grid gap-2 border-t border-border pt-3">
        {appearances.map((item) => {
          const dateLabel = formatDate(item.occurredAt);
          const contextParts = [
            dateLabel,
            formatDaysAgo(item.daysAgo),
            item.lotNumber ? `Lote ${item.lotNumber}` : null,
            item.auctionName,
          ].filter(Boolean);
          const linkContext = [item.lotNumber ? `do lote ${item.lotNumber}` : null, `de ${dateLabel}`]
            .filter(Boolean)
            .join(" ");

          return (
            <li
              key={item.listingId}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-caption"
            >
              <div className="grid min-w-0 gap-0.5">
                <span className="font-medium text-foreground tabular-nums">{formatRelistOutcomeText(item)}</span>
                <span className="truncate text-muted tabular-nums">{contextParts.join(" · ")}</span>
              </div>
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded-sm text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-2 focus-visible:outline-transparent print:hidden"
              >
                Ver anúncio
                <ExternalLink aria-hidden="true" className="size-3" />
                <span className="sr-only"> {linkContext} (abre em nova aba)</span>
              </a>
            </li>
          );
        })}
      </ol>

      {count > appearances.length ? (
        <p className="text-caption text-muted">
          Mostrando as {appearances.length} aparições mais recentes de {count} nos últimos 180 dias.
        </p>
      ) : null}
    </section>
  );
}
