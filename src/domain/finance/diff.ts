import { type Bps, type Cents, cents } from "../money";
import { type AnalysisInputs, type CommissionMode } from "./calculator";

/**
 * Comparação estrutural (diff) entre duas versões da análise de um lote (D-88).
 * Puro: compara apenas premissas semanticamente ativas (ex.: ignora comissão fixa quando ambas são percentuais)
 * e devolve somente os campos alterados mais o impacto no lance máximo.
 */

export type AnalysisDiffSnapshot = {
  id: string;
  version: number;
  status: "draft" | "fixed";
  /** Versão da fórmula quando fixada (`< 3` tinha `debtsCost`/`sellingCost`/`taxCost` nulos equivalentes a zero). */
  formulaVersion?: number | null;
  inputs: AnalysisInputs;
  fipeValue: Cents | null;
  expectedHoldDays?: number | null;
  maxBid: Cents | null;
  isViable: boolean | null;
  notes: string | null;
};

export type DiffMoneyField =
  | "marketValue"
  | "fipeValue"
  | "repairCost"
  | "documentationCost"
  | "transportCost"
  | "tiresCost"
  | "serviceCost"
  | "otherFees"
  | "debtsCost"
  | "sellingCost"
  | "taxCost";

export type DiffValue =
  | { kind: "money"; value: Cents | null }
  | { kind: "days"; value: number | null }
  | { kind: "commission"; mode: CommissionMode | null; fixed: Cents | null; rate: Bps | null }
  | { kind: "rate_or_money"; amount: Cents | null; rate: Bps | null };

export type AnalysisDiffField = DiffMoneyField | "commission" | "riskReserve" | "desiredMargin" | "expectedHoldDays";

export type AnalysisFieldChange = {
  field: AnalysisDiffField;
  before: DiffValue;
  after: DiffValue;
  /** Diferença numérica (after − before) quando ambos os lados são centavos comparáveis. */
  deltaCents: Cents | null;
  /** Diferença em bps (after − before) quando ambos os lados são percentuais comparáveis. */
  deltaBps: number | null;
  /** Diferença em dias (after − before) quando ambos os lados são dias de giro comparáveis. */
  deltaDays: number | null;
};

export type AnalysisDiff = {
  baseVersion: number;
  targetVersion: number;
  changes: AnalysisFieldChange[];
  notesChanged: boolean;
  baseNotes: string | null;
  targetNotes: string | null;
  maxBidDelta: Cents | null;
  viabilityChanged: boolean;
};

const MONEY_FIELDS: readonly DiffMoneyField[] = [
  "marketValue",
  "fipeValue",
  "repairCost",
  "documentationCost",
  "transportCost",
  "tiresCost",
  "serviceCost",
  "otherFees",
  "debtsCost",
  "sellingCost",
  "taxCost",
];

const LEGACY_V3_FIELDS = new Set<DiffMoneyField>(["debtsCost", "sellingCost", "taxCost"]);

function moneyValueOf(snapshot: AnalysisDiffSnapshot, field: DiffMoneyField): Cents | null {
  if (field === "fipeValue") return snapshot.fipeValue;
  const value = snapshot.inputs[field];
  if (
    value === null &&
    LEGACY_V3_FIELDS.has(field) &&
    snapshot.status === "fixed" &&
    snapshot.formulaVersion != null &&
    snapshot.formulaVersion < 3
  ) {
    return cents(0);
  }
  return value;
}

function commissionChanged(a: AnalysisInputs, b: AnalysisInputs): boolean {
  if (a.commissionMode !== b.commissionMode) return true;
  if (a.commissionMode === "fixed") return a.commissionFixed !== b.commissionFixed;
  if (a.commissionMode === "percentage") return a.commissionRateBps !== b.commissionRateBps;
  return false;
}

function rateOrMoneyDelta(
  beforeAmount: Cents | null,
  beforeRate: Bps | null,
  afterAmount: Cents | null,
  afterRate: Bps | null,
): { changed: boolean; deltaCents: Cents | null; deltaBps: number | null } {
  const beforeIsRate = beforeRate !== null;
  const afterIsRate = afterRate !== null;
  if (beforeIsRate !== afterIsRate) {
    return { changed: true, deltaCents: null, deltaBps: null };
  }
  if (beforeIsRate && afterIsRate) {
    return {
      changed: beforeRate !== afterRate,
      deltaCents: null,
      deltaBps: afterRate - beforeRate,
    };
  }
  const changed = beforeAmount !== afterAmount;
  const deltaCents = beforeAmount !== null && afterAmount !== null ? cents(afterAmount - beforeAmount) : null;
  return { changed, deltaCents, deltaBps: null };
}

function normalizeNotes(value: string | null): string {
  return (value ?? "").trim();
}

function pushMoneyChanges(
  base: AnalysisDiffSnapshot,
  target: AnalysisDiffSnapshot,
  changes: AnalysisFieldChange[],
): void {
  for (const field of MONEY_FIELDS) {
    const before = moneyValueOf(base, field);
    const after = moneyValueOf(target, field);
    if (before === after) continue;
    changes.push({
      field,
      before: { kind: "money", value: before },
      after: { kind: "money", value: after },
      deltaCents: before !== null && after !== null ? cents(after - before) : null,
      deltaBps: null,
      deltaDays: null,
    });
  }
}

function pushCommissionChange(
  baseInputs: AnalysisInputs,
  targetInputs: AnalysisInputs,
  changes: AnalysisFieldChange[],
): void {
  if (!commissionChanged(baseInputs, targetInputs)) return;
  const sameFixed = baseInputs.commissionMode === "fixed" && targetInputs.commissionMode === "fixed";
  const samePct = baseInputs.commissionMode === "percentage" && targetInputs.commissionMode === "percentage";
  const deltaCents =
    sameFixed && baseInputs.commissionFixed !== null && targetInputs.commissionFixed !== null
      ? cents(targetInputs.commissionFixed - baseInputs.commissionFixed)
      : null;
  const deltaBps =
    samePct && baseInputs.commissionRateBps !== null && targetInputs.commissionRateBps !== null
      ? targetInputs.commissionRateBps - baseInputs.commissionRateBps
      : null;
  changes.push({
    field: "commission",
    before: {
      kind: "commission",
      mode: baseInputs.commissionMode,
      fixed: baseInputs.commissionFixed,
      rate: baseInputs.commissionRateBps,
    },
    after: {
      kind: "commission",
      mode: targetInputs.commissionMode,
      fixed: targetInputs.commissionFixed,
      rate: targetInputs.commissionRateBps,
    },
    deltaCents,
    deltaBps,
    deltaDays: null,
  });
}

function pushRateOrMoneyChange(
  field: "riskReserve" | "desiredMargin",
  beforeAmount: Cents | null,
  beforeRate: Bps | null,
  afterAmount: Cents | null,
  afterRate: Bps | null,
  changes: AnalysisFieldChange[],
): void {
  const diff = rateOrMoneyDelta(beforeAmount, beforeRate, afterAmount, afterRate);
  if (!diff.changed) return;
  changes.push({
    field,
    before: { kind: "rate_or_money", amount: beforeAmount, rate: beforeRate },
    after: { kind: "rate_or_money", amount: afterAmount, rate: afterRate },
    deltaCents: diff.deltaCents,
    deltaBps: diff.deltaBps,
    deltaDays: null,
  });
}

function pushHoldDaysChange(baseDays: number | null, targetDays: number | null, changes: AnalysisFieldChange[]): void {
  if (baseDays === targetDays) return;
  changes.push({
    field: "expectedHoldDays",
    before: { kind: "days", value: baseDays },
    after: { kind: "days", value: targetDays },
    deltaCents: null,
    deltaBps: null,
    deltaDays: baseDays !== null && targetDays !== null ? targetDays - baseDays : null,
  });
}

export function diffAnalyses(base: AnalysisDiffSnapshot, target: AnalysisDiffSnapshot): AnalysisDiff {
  const changes: AnalysisFieldChange[] = [];
  pushMoneyChanges(base, target, changes);
  pushCommissionChange(base.inputs, target.inputs, changes);
  pushRateOrMoneyChange(
    "riskReserve",
    base.inputs.riskReserve,
    base.inputs.riskReserveRateBps,
    target.inputs.riskReserve,
    target.inputs.riskReserveRateBps,
    changes,
  );
  pushRateOrMoneyChange(
    "desiredMargin",
    base.inputs.desiredMargin,
    base.inputs.desiredMarginRateBps,
    target.inputs.desiredMargin,
    target.inputs.desiredMarginRateBps,
    changes,
  );
  pushHoldDaysChange(base.expectedHoldDays ?? null, target.expectedHoldDays ?? null, changes);

  const maxBidDelta = base.maxBid !== null && target.maxBid !== null ? cents(target.maxBid - base.maxBid) : null;
  const viabilityChanged = base.isViable !== null && target.isViable !== null && base.isViable !== target.isViable;
  const notesChanged = normalizeNotes(base.notes) !== normalizeNotes(target.notes);

  return {
    baseVersion: base.version,
    targetVersion: target.version,
    changes,
    notesChanged,
    baseNotes: base.notes,
    targetNotes: target.notes,
    maxBidDelta,
    viabilityChanged,
  };
}
