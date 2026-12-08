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
  let fitsBudgetCount = 0;

  for (const candidate of candidates) {
    const metrics = computeCandidateMetrics(candidate, budget);
    if (metrics.budgetGap !== null && metrics.budgetGap >= 0) fitsBudgetCount += 1;
    items.set(candidate.id, metrics);
  }

  return {
    items,
    highlights: buildHighlights(candidates, items, options.now.getTime()),
    fitsBudgetCount: budget === null ? null : fitsBudgetCount,
  };
}

function computeCandidateMetrics(candidate: LotCompareCandidate, budget: Cents | null): LotCompareMetrics {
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

  return { room, limitComparison, limitFit: fit, returnMetrics, diligenceSummary, budgetGap };
}

function positiveOrNull(value: number | null | undefined): number | null {
  return value != null && value > 0 ? value : null;
}

function buildHighlights(
  candidates: readonly LotCompareCandidate[],
  items: ReadonlyMap<string, LotCompareMetrics>,
  nowMs: number,
): ComparisonHighlights {
  const score = (pick: (candidate: LotCompareCandidate, metrics: LotCompareMetrics) => number | null) =>
    candidates.map((candidate) => {
      const metrics = items.get(candidate.id);
      return { id: candidate.id, score: metrics ? pick(candidate, metrics) : null };
    });

  return {
    bestRoomIds: pickLeaders(
      score((_, metrics) => positiveOrNull(metrics.room)),
      "max",
    ),
    lowestCapitalIds: pickLeaders(
      score((candidate) => (candidate.fixedLimit?.isViable ? positiveOrNull(candidate.totalAtMaxBid) : null)),
      "min",
    ),
    bestMonthlyRoiIds: pickLeaders(
      score((_, metrics) => positiveOrNull(metrics.returnMetrics?.monthlyRoiRatio)),
      "max",
    ),
    bestTotalRoiIds: pickLeaders(
      score((_, metrics) => positiveOrNull(metrics.returnMetrics?.roiRatio)),
      "max",
    ),
    bestDiligenceIds: pickLeaders(
      score(
        (_, metrics) => -metrics.diligenceSummary.criticalPending.length * 100 + metrics.diligenceSummary.completed,
      ),
      "max",
    ),
    soonestClosingIds: pickLeaders(
      score((candidate) =>
        candidate.endsAt !== null && candidate.endsAt.getTime() > nowMs ? candidate.endsAt.getTime() : null,
      ),
      "min",
    ),
  };
}
