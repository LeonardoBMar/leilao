import {
  calculateReturnMetrics,
  compareToFixedLimit,
  type FixedLimit,
  type LimitComparison,
  type ReturnMetrics,
  roomToFixedLimit,
} from "@/domain/finance/calculator";
import { type LimitFit, limitFit, type PriceEstimate } from "@/domain/listings/estimates";
import { type DiligenceChecklist, type DiligenceSummary, summarizeDiligence } from "@/domain/lots/diligence";
import { type Cents, cents } from "@/domain/money";

export const MIN_COMPARE_LOTS = 2;
export const MAX_COMPARE_LOTS = 4;

export function canCompareCount(count: number): boolean {
  return count >= MIN_COMPARE_LOTS && count <= MAX_COMPARE_LOTS;
}

export type LotCompareCandidate = {
  id: string;
  currentBid: Cents | null;
  fixedLimit: FixedLimit | null;
  totalAtMaxBid: Cents | null;
  marginAtMaxBid: Cents | null;
  expectedHoldDays: number | null;
  price: PriceEstimate | null;
  diligence: DiligenceChecklist;
  endsAt: Date | null;
};

export type LotCompareMetrics = {
  room: Cents | null;
  limitComparison: LimitComparison;
  limitFit: LimitFit | null;
  returnMetrics: ReturnMetrics | null;
  diligenceSummary: DiligenceSummary;
  /** Diferença entre o capital informado e `totalAtMaxBid` (`>= 0` cabe no capital). */
  budgetGap: Cents | null;
};

export type ComparisonHighlights = {
  bestRoomIds: ReadonlySet<string>;
  lowestCapitalIds: ReadonlySet<string>;
  bestMonthlyRoiIds: ReadonlySet<string>;
  bestTotalRoiIds: ReadonlySet<string>;
  bestDiligenceIds: ReadonlySet<string>;
  soonestClosingIds: ReadonlySet<string>;
};

export type LotComparisonResult = {
  items: ReadonlyMap<string, LotCompareMetrics>;
  highlights: ComparisonHighlights;
  /** Quantos candidatos têm `totalAtMaxBid` conhecido e cabem no `budgetCents`; `null` sem orçamento. */
  fitsBudgetCount: number | null;
};

function pickLeaders(
  entries: readonly { id: string; score: number | null }[],
  mode: "max" | "min",
): ReadonlySet<string> {
  const valid = entries.filter((entry): entry is { id: string; score: number } => entry.score !== null);
  const first = valid[0];
  if (!first || valid.length < 2) return new Set();

  let best = first.score;
  let worst = first.score;
  for (const entry of valid) {
    if (mode === "max") {
      if (entry.score > best) best = entry.score;
      if (entry.score < worst) worst = entry.score;
    } else {
      if (entry.score < best) best = entry.score;
      if (entry.score > worst) worst = entry.score;
    }
  }

  // Se todos os candidatos comparáveis empatam, não destacamos um vencedor artificial.
  if (best === worst) return new Set();
  return new Set(valid.filter((entry) => entry.score === best).map((entry) => entry.id));
}

/**
 * Calcula métricas derivadas e destaques objetivos para a matriz de comparação lado a lado (D-103).
 * Puro e determinístico: não atribui pesos subjetivos nem esconde lotes sem análise.
 */
export function buildLotComparison(
  candidates: readonly LotCompareCandidate[],
  options: { now: Date; budgetCents?: Cents | null },
): LotComparisonResult {
  const budget = options.budgetCents != null && options.budgetCents > 0 ? options.budgetCents : null;
  const items = new Map<string, LotCompareMetrics>();

  const roomEntries: { id: string; score: number | null }[] = [];
  const capitalEntries: { id: string; score: number | null }[] = [];
  const monthlyRoiEntries: { id: string; score: number | null }[] = [];
  const totalRoiEntries: { id: string; score: number | null }[] = [];
  const diligenceEntries: { id: string; score: number | null }[] = [];
  const closingEntries: { id: string; score: number | null }[] = [];

  let fitsBudgetCount = 0;

  for (const candidate of candidates) {
    const maxBid = candidate.fixedLimit?.isViable ? candidate.fixedLimit.maxBid : null;
    const room = roomToFixedLimit(candidate.fixedLimit, candidate.currentBid);
    const limitComparison = compareToFixedLimit(candidate.fixedLimit, candidate.currentBid);
    const fit = candidate.price === null ? null : limitFit(candidate.price, maxBid);
    const returnMetrics =
      candidate.totalAtMaxBid !== null && candidate.marginAtMaxBid !== null
        ? calculateReturnMetrics(candidate.totalAtMaxBid, candidate.marginAtMaxBid, candidate.expectedHoldDays)
        : null;
    const diligenceSummary = summarizeDiligence(candidate.diligence);
    const budgetGap =
      budget !== null && candidate.totalAtMaxBid !== null ? cents(budget - candidate.totalAtMaxBid) : null;

    if (budgetGap !== null && budgetGap >= 0) fitsBudgetCount += 1;

    items.set(candidate.id, {
      room,
      limitComparison,
      limitFit: fit,
      returnMetrics,
      diligenceSummary,
      budgetGap,
    });

    roomEntries.push({ id: candidate.id, score: room !== null && room > 0 ? room : null });
    capitalEntries.push({
      id: candidate.id,
      score:
        candidate.fixedLimit?.isViable && candidate.totalAtMaxBid !== null && candidate.totalAtMaxBid > 0
          ? candidate.totalAtMaxBid
          : null,
    });
    monthlyRoiEntries.push({
      id: candidate.id,
      score:
        returnMetrics?.monthlyRoiRatio != null && returnMetrics.monthlyRoiRatio > 0
          ? returnMetrics.monthlyRoiRatio
          : null,
    });
    totalRoiEntries.push({
      id: candidate.id,
      score: returnMetrics && returnMetrics.roiRatio > 0 ? returnMetrics.roiRatio : null,
    });
    diligenceEntries.push({
      id: candidate.id,
      score: -diligenceSummary.criticalPending.length * 100 + diligenceSummary.completed,
    });
    closingEntries.push({
      id: candidate.id,
      score:
        candidate.endsAt !== null && candidate.endsAt.getTime() > options.now.getTime()
          ? candidate.endsAt.getTime()
          : null,
    });
  }

  return {
    items,
    highlights: {
      bestRoomIds: pickLeaders(roomEntries, "max"),
      lowestCapitalIds: pickLeaders(capitalEntries, "min"),
      bestMonthlyRoiIds: pickLeaders(monthlyRoiEntries, "max"),
      bestTotalRoiIds: pickLeaders(totalRoiEntries, "max"),
      bestDiligenceIds: pickLeaders(diligenceEntries, "max"),
      soonestClosingIds: pickLeaders(closingEntries, "min"),
    },
    fitsBudgetCount: budget === null ? null : fitsBudgetCount,
  };
}
