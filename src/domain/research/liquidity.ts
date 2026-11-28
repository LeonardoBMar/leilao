import { percentile } from "../listings/estimates";

/**
 * Liquidez e escalada nas últimas 24h para o Avaliar (D-99). Puro.
 *
 * - Liquidez: taxa de venda entre lotes encerrados (`sold` vs. `unsold`/`conditional`) e mediana de lances.
 * - Escalada 24h: fração do valor final que acontece nas últimas 24 horas antes do encerramento.
 */

export const MIN_LIQUIDITY_SAMPLE = 5;
export const MIN_ESCALATION_SAMPLE = 5;

export type SignalScope = "model" | "category";

export type ClosedListingSample = {
  status: "sold" | "unsold" | "conditional";
  bidCount: number | null;
};

export type LiquiditySummary = {
  /** Proporção vendida sobre lotes decididos (`sold / (sold + unsold + conditional)`), de 0 a 1. */
  sellThroughRate: number;
  /** Proporção condicional sobre lotes decididos, de 0 a 1. */
  conditionalRate: number;
  /** Proporção sem venda sobre lotes decididos, de 0 a 1. */
  unsoldRate: number;
  soldCount: number;
  decidedCount: number;
  /** Mediana da contagem de lances nos lotes vendidos com `bidCount > 0`; `null` com menos de 5 amostras. */
  medianBidCount: number | null;
  scope: SignalScope;
};

export type Escalation24hSummary = {
  /** Mediana de `lance_24h / lance_final`, limitada a `[0, 1]`. */
  medianShareAt24h: number;
  /** Fração mediana do preço final formada nas últimas 24h (`1 - medianShareAt24h`). */
  last24hShare: number;
  /** Quantas vendas tinham observação 24h antes do encerramento. */
  n: number;
  scope: SignalScope;
};

/**
 * Resume liquidez a partir de lotes encerrados (`sold`, `unsold`, `conditional`).
 * Retorna `null` quando há menos de `MIN_LIQUIDITY_SAMPLE` lotes decididos.
 */
export function summarizeLiquidity(
  samples: readonly ClosedListingSample[],
  scope: SignalScope,
): LiquiditySummary | null {
  const decidedCount = samples.length;
  if (decidedCount < MIN_LIQUIDITY_SAMPLE) return null;

  let soldCount = 0;
  let conditionalCount = 0;
  let unsoldCount = 0;
  const bidCounts: number[] = [];

  for (const sample of samples) {
    if (sample.status === "sold") {
      soldCount += 1;
      if (sample.bidCount !== null && sample.bidCount > 0) bidCounts.push(sample.bidCount);
    } else if (sample.status === "conditional") {
      conditionalCount += 1;
    } else {
      unsoldCount += 1;
    }
  }

  let medianBidCount: number | null = null;
  if (bidCounts.length >= MIN_LIQUIDITY_SAMPLE) {
    const sorted = bidCounts.toSorted((a, b) => a - b);
    medianBidCount = Math.round(percentile(sorted, 0.5));
  }

  return {
    sellThroughRate: soldCount / decidedCount,
    conditionalRate: conditionalCount / decidedCount,
    unsoldRate: unsoldCount / decidedCount,
    soldCount,
    decidedCount,
    medianBidCount,
    scope,
  };
}

/**
 * Resume a escalada nas últimas 24h a partir das proporções `lance_24h / lance_final`.
 * Valores inválidos (`<= 0` ou `> 1`) são descartados. Retorna `null` com menos de `MIN_ESCALATION_SAMPLE` pontos.
 */
export function summarizeEscalation24h(
  ratiosAt24h: readonly number[],
  scope: SignalScope,
): Escalation24hSummary | null {
  const valid = ratiosAt24h.filter((ratio) => Number.isFinite(ratio) && ratio > 0 && ratio <= 1);
  if (valid.length < MIN_ESCALATION_SAMPLE) return null;
  const sorted = valid.toSorted((a, b) => a - b);
  const medianShareAt24h = percentile(sorted, 0.5);
  return {
    medianShareAt24h,
    last24hShare: Math.max(0, 1 - medianShareAt24h),
    n: sorted.length,
    scope,
  };
}
