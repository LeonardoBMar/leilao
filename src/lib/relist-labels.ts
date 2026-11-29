import type { RelistAppearance, RelistOutcomeKind } from "@/domain/listings/relist";
import { formatBRL } from "@/lib/format";

/** Texto curto de tempo decorrido em pt-BR: "hoje", "ontem", "há 14 dias". */
export function formatDaysAgo(daysAgo: number): string {
  if (daysAgo <= 0) return "hoje";
  if (daysAgo === 1) return "ontem";
  return `há ${daysAgo} dias`;
}

/** Rótulo de contagem de reaparições anteriores: "1× antes", "2× antes". */
export function relistCountBadge(count: number): string {
  return `${count}× antes`;
}

/** Rótulo por extenso de contagem: "1 aparição anterior", "2 aparições anteriores". */
export function relistCountLabel(count: number): string {
  return count === 1 ? "1 aparição anterior" : `${count} aparições anteriores`;
}

/**
 * Resumo humano de uma aparição anterior para o bloco "Já apareceu antes":
 * ex.: "Condicional negado em R$ 42.000,00 há 14 dias" ou "Sem lance a R$ 35.000,00 há 21 dias".
 */
export function formatRelistAppearanceSummary(appearance: RelistAppearance): string {
  const when = formatDaysAgo(appearance.daysAgo);
  const outcome = formatRelistOutcomeText(appearance);
  return `${outcome} ${when}`;
}

/** Parte do desfecho/lance sem a data relativa (útil quando a data já aparece separada na linha). */
export function formatRelistOutcomeText(
  appearance: Pick<RelistAppearance, "outcomeKind" | "lastBid" | "minimumBid">,
): string {
  const { outcomeKind, lastBid, minimumBid } = appearance;

  switch (outcomeKind) {
    case "conditional_denied":
      return lastBid !== null ? `Condicional negado em ${formatBRL(lastBid)}` : "Condicional negado";
    case "unsold_no_bid":
      return minimumBid !== null ? `Sem lance a ${formatBRL(minimumBid)}` : "Sem lance";
    case "unsold_with_bid":
      return lastBid !== null ? `Sem arrematação em ${formatBRL(lastBid)}` : "Sem arrematação";
    case "withdrawn":
      return "Retirado do pregão";
    case "sold_relisted":
      return lastBid !== null ? `Constou vendido por ${formatBRL(lastBid)} (relistado)` : "Constou vendido (relistado)";
    case "unknown":
      return lastBid !== null
        ? `Encerrado sem desfecho (último lance ${formatBRL(lastBid)})`
        : "Encerrado sem desfecho";
  }
}

export const RELIST_OUTCOME_VARIANTS = {
  conditional_denied: "warning",
  unsold_no_bid: "default",
  unsold_with_bid: "default",
  withdrawn: "outline",
  sold_relisted: "destructive",
  unknown: "outline",
} as const satisfies Record<RelistOutcomeKind, "warning" | "default" | "outline" | "destructive">;
