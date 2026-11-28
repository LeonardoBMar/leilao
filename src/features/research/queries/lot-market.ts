import "server-only";

import { cache } from "react";

import { vehicleFamilyKey } from "@/domain/listings/vehicle-family";
import { DEFAULT_EVALUATE_FILTERS, evaluate, type EvaluateFilters, targetFilters } from "@/domain/research/evaluate";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";

import { evaluateScopeLabel } from "../labels";
import { evaluateHref } from "../search";
import type { EvaluationView, LotMarketReference, LotMarketVariant } from "../types";
import { getLotTarget, keyOfVehicle, loadModelSales, lotTargetSelect, salesInWindow, toLotTarget } from "./evaluate";
import { loadFipeVersionLabels, salesSince } from "./sql";

function bandOf(answer: EvaluationView["answer"]): LotMarketReference["band"] {
  return answer.kind === "band"
    ? { low: answer.low, median: answer.median, high: answer.high, confidence: answer.confidence }
    : null;
}

const VARIANT_LABELS = {
  model: "Modelo base",
  family: "Mesma família",
  version: "Mesma versão FIPE",
} as const;

export function toLotMarketVariant(
  filters: EvaluateFilters,
  evaluation: Pick<EvaluationView, "level" | "comparables" | "answer">,
  versionLabels: Record<string, string>,
): LotMarketVariant {
  return {
    level: evaluation.level,
    label: VARIANT_LABELS[evaluation.level],
    scope: evaluateScopeLabel(filters, versionLabels),
    href: evaluateHref(filters),
    sales: evaluation.comparables.flatMap(({ sale, excluded }) =>
      excluded ? [] : [{ id: sale.id, finalBid: sale.finalBid }],
    ),
    band: bandOf(evaluation.answer),
  };
}

/**
 * Seleciona variantes distintas do recorte comparável (`model` → `family` → `version`), omitindo variantes sem faixa
 * (`n < 5`) ou cuja contagem de vendas seja idêntica à variante imediatamente mais ampla (D-99).
 */
export function buildMarketVariants(
  base: LotMarketVariant,
  candidates: readonly (LotMarketVariant | null)[],
): LotMarketVariant[] {
  const variants: LotMarketVariant[] = [base];
  for (const candidate of candidates) {
    if (candidate === null || candidate.band === null) continue;
    const previous = variants[variants.length - 1];
    if (previous && (candidate.level === previous.level || candidate.sales.length === previous.sales.length)) {
      continue;
    }
    variants.push(candidate);
  }
  return variants;
}

function toLotMarketReference(
  lotId: string,
  filters: EvaluateFilters,
  evaluation: Pick<EvaluationView, "level" | "comparables" | "answer">,
  versionLabels: Record<string, string>,
  variants?: LotMarketVariant[],
): LotMarketReference {
  const base = toLotMarketVariant(filters, evaluation, versionLabels);
  return {
    level: base.level,
    scope: base.scope,
    href: evaluateHref({ ...DEFAULT_EVALUATE_FILTERS, lot: lotId }),
    sales: base.sales,
    band: base.band,
    ...(variants && variants.length > 1 ? { variants } : {}),
  };
}

/**
 * Mercado do lote para a análise (bloco Concorrência e snapshot da fixação, docs/PLANO-MERCADO.md §8): o mesmo recorte
 * do preço provável e do painel da ficha, com variantes por família e versão FIPE quando há amostra mínima (D-99).
 * Com `until`, só as vendas encerradas antes dele (a faixa da época, para a Calibração). Lote de outro dono ou sem
 * marca e modelo é `null`.
 */
export const getLotMarketReference = cache(
  async (lotId: string, until: Date | null = null): Promise<LotMarketReference | null> => {
    const lot = await getLotTarget(lotId);
    if (lot === null) return null;
    const filters = targetFilters(lot.target, lot.id, []);
    if (filters.vehicle === null) return null;
    const key = keyOfVehicle(filters.vehicle);
    const sales = salesInWindow(await loadModelSales([key], salesSince(until), until), key, until);
    const baseEval = evaluate(sales, filters, lot.target);

    const familyKey = vehicleFamilyKey(lot.target.brand, lot.target.model, lot.target.category);
    const familyFilters = familyKey ? { ...filters, family: familyKey, version: null } : null;
    const familyEval = familyFilters ? evaluate(sales, familyFilters, lot.target) : null;

    const versionCode = lot.target.fipeCode;
    const versionFilters = versionCode ? { ...filters, family: null, version: versionCode } : null;
    const versionEval = versionFilters ? evaluate(sales, versionFilters, lot.target) : null;

    const versionCodes = [...baseEval.versions.map((option) => option.value), ...(versionCode ? [versionCode] : [])];
    const versionLabels = await loadFipeVersionLabels(versionCodes);

    const variants = buildMarketVariants(toLotMarketVariant(filters, baseEval, versionLabels), [
      familyFilters && familyEval ? toLotMarketVariant(familyFilters, familyEval, versionLabels) : null,
      versionFilters && versionEval ? toLotMarketVariant(versionFilters, versionEval, versionLabels) : null,
    ]);

    return toLotMarketReference(lot.id, filters, baseEval, versionLabels, variants);
  },
);

/**
 * Mesma referência de `getLotMarketReference`, em lote (duas consultas para todos os lotes, sem N+1) para fixar vários
 * rascunhos de uma só vez.
 */
export async function getLotMarketReferences(
  lotIds: readonly string[],
  until: Date | null = null,
): Promise<Map<string, LotMarketReference>> {
  const user = await requireUser();
  if (lotIds.length === 0) return new Map();
  const uniqueLotIds = [...new Set(lotIds)];
  const lots = await db.lot.findMany({
    where: { id: { in: uniqueLotIds }, ownerId: user.id },
    select: lotTargetSelect,
  });
  const wanted = lots.flatMap((raw) => {
    const lot = toLotTarget(raw);
    const filters = targetFilters(lot.target, lot.id, []);
    return filters.vehicle === null
      ? []
      : [{ lotId: raw.id, target: lot.target, filters, key: keyOfVehicle(filters.vehicle) }];
  });
  if (wanted.length === 0) return new Map();

  const sales = await loadModelSales([...new Set(wanted.map((item) => item.key))], salesSince(until), until);
  const evaluated = wanted.map((item) => ({
    ...item,
    evaluation: evaluate(salesInWindow(sales, item.key, until), item.filters, item.target),
  }));
  const versionLabels = await loadFipeVersionLabels(
    evaluated.flatMap(({ evaluation }) => evaluation.versions.map((option) => option.value)),
  );

  return new Map(
    evaluated.map(({ lotId, filters, evaluation }) => [
      lotId,
      toLotMarketReference(lotId, filters, evaluation, versionLabels),
    ]),
  );
}

/**
 * Faixa da época de vários lotes do usuário (Calibração): a mesma de `getLotMarketReference` com `until`, mas com os
 * lotes numa consulta e as vendas de todos os modelos noutra, em vez de três consultas por lote (D-79). Lote de outro
 * dono, sem marca e modelo ou com menos de 5 vendas fica sem faixa.
 */
export async function getLotMarketBands(
  items: readonly { lotId: string; until: Date }[],
): Promise<Map<string, LotMarketReference["band"]>> {
  const user = await requireUser();
  if (items.length === 0) return new Map();
  const lots = await db.lot.findMany({
    where: { id: { in: items.map((item) => item.lotId) }, ownerId: user.id },
    select: lotTargetSelect,
  });
  const targets = new Map(lots.map((lot) => [lot.id, toLotTarget(lot)]));
  const wanted = items.flatMap(({ lotId, until }) => {
    const lot = targets.get(lotId);
    if (lot === undefined) return [];
    const filters = targetFilters(lot.target, lot.id, []);
    return filters.vehicle === null
      ? []
      : [{ lotId, until, target: lot.target, filters, key: keyOfVehicle(filters.vehicle) }];
  });
  if (wanted.length === 0) return new Map();
  const untils = wanted.map((item) => item.until.getTime());
  const sales = await loadModelSales(
    [...new Set(wanted.map((item) => item.key))],
    salesSince(new Date(Math.min(...untils))),
    new Date(Math.max(...untils)),
  );
  return new Map(
    wanted.map(({ lotId, until, target, filters, key }) => [
      lotId,
      bandOf(evaluate(salesInWindow(sales, key, until), filters, target).answer),
    ]),
  );
}
