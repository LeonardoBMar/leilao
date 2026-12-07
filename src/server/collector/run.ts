import "server-only";

import { DEFAULT_REGION, type RegionConfig } from "@/domain/listings/region";
import type { SourceAdapter } from "@/sources/types";

import { db } from "../db";
import { env } from "../env";
import { createFipeCatalog, type FipeCatalog } from "../fipe/catalog";
import { ensureFipeCatalog, type FipeImportResult } from "../fipe/dataset";
import { enrichMarketValues } from "../fipe/enrich";
import { type EngineQualityRefreshSummary, refreshEngineQualitySnapshot } from "../market/engine-quality";
import { createAlerts } from "./alerts";
import { createPoliteFetcher, type PoliteFetcher } from "./http";
import { recordTrackedResults, syncTrackedLots } from "./lots";
import { pruneCatalogStorage, type RetentionSummary } from "./retention";
import {
  type CollectionMode,
  collectSource,
  describeError,
  MAX_ERROR_SAMPLES,
  type PlaceLoad,
  type RunError,
  type SourceRunSummary,
  visitListing,
} from "./source-runner";
import { loadActiveRegions, loadPlaceLookup } from "./store";

export type { CollectionMode, SourceRunSummary };
export { visitListing };

/**
 * Tempo das fontes numa execução. O job tem 20 min (`.github/workflows/collect.yml`); sobram ~8 para instalar, para
 * os passos comuns (lotes ligados, alertas) e para fechar os registros.
 */
const DEFAULT_BUDGET_MS = 12 * 60_000;
/** Execução ainda "running" depois disto foi morta antes de fechar o registro (o job passa de 20 min). */
const STALE_RUN_MS = 30 * 60_000;
/** Depois das fontes, tempo para casar na FIPE os anúncios gravados no fim da coleta (D-47, D-51). */
const FIPE_TAIL_MS = 2 * 60_000;

export type CollectionSummary = {
  mode: CollectionMode;
  status: "succeeded" | "failed";
  sources: SourceRunSummary[];
  /** Lotes de usuários cujo lance atual veio do anúncio ligado (etapa 3). */
  lotsUpdated: number;
  /** Resultados registrados sozinhos nos lotes ligados a anúncios encerrados (etapa 4). */
  resultsRecorded: number;
  alertsCreated: number;
  /** Anúncios que ganharam valor de mercado casado na FIPE nesta execução (D-47). */
  marketValuesMatched: number;
  /** Meses da tabela FIPE baixados (ou tentados) do dataset nesta execução (D-51); vazio se nada faltava. */
  fipeImports: FipeImportResult[];
  /** Manutenção de armazenamento executada ao fim da coleta (D-87). */
  maintenance: RetentionSummary;
  /** Atualização semanal do backtest de qualidade do motor (`engine_quality_snapshots`); nula em caso de erro. */
  engineQuality: EngineQualityRefreshSummary | null;
  /**
   * Problemas do valor de mercado (importação da tabela, casamento). Só aviso no log: não marcam a coleta como falha,
   * porque o anúncio fica pendente e a próxima execução tenta de novo.
   */
  warnings: string[];
  /** Falhas dos passos comuns a todas as fontes (lotes ligados, alertas). */
  errors: RunError[];
};

type RunOptions = {
  sources: readonly SourceAdapter[];
  /** `full` (padrão): descoberta + revisitas + FIPE + manutenção. `tracked`: só lotes ligados a usuários (D-100). */
  mode?: CollectionMode;
  /** Limite de anúncios lidos por fonte nesta execução (a descoberta não conta). */
  maxVisits?: number;
  /**
   * Um acesso educado por fonte: o intervalo mínimo vale por site, então fontes diferentes andam em paralelo. Recebe o
   * fim do tempo da execução (ms desde a época), depois do qual o acesso não faz mais requisições.
   */
  createFetcher?: (source: SourceAdapter, deadline: number) => PoliteFetcher;
  /** Tempo das fontes nesta execução; depois dele as fontes param e os passos comuns rodam. */
  budgetMs?: number;
  /**
   * Catálogo da FIPE para o casamento do valor de mercado. Padrão: o do banco, com a importação do mês que faltar,
   * se `FIPE_LOOKUP` não for "off"; `null` desliga.
   */
  fipe?: FipeCatalog | null;
  now?: () => Date;
};

function resolveCatalog(mode: CollectionMode, fipe: FipeCatalog | null | undefined): FipeCatalog | null {
  if (mode === "tracked") return null;
  if (fipe !== undefined) return fipe;
  return env.FIPE_LOOKUP === "on" ? createFipeCatalog() : null;
}

async function prepareFipeCatalog(
  catalog: FipeCatalog | null,
  fipe: FipeCatalog | null | undefined,
  startedAt: Date,
  warn: (msg: string) => void,
): Promise<FipeImportResult[]> {
  if (!catalog || fipe !== undefined) return [];
  try {
    const fipeImports = await ensureFipeCatalog({ now: startedAt });
    for (const result of fipeImports) {
      if (result.kind === "failed") warn(`tabela FIPE ${result.month}: ${result.error}`);
    }
    return fipeImports;
  } catch (error) {
    warn(`tabela FIPE: ${describeError(error)}`);
    return [];
  }
}

function createFipeEnricher(catalog: FipeCatalog | null, now: () => Date, warn: (msg: string) => void) {
  let stopped = false;
  return async (until: number, concurrency: number): Promise<number> => {
    if (!catalog || stopped) return 0;
    try {
      const summary = await enrichMarketValues({ catalog, now, deadline: until, concurrency });
      if (summary.stoppedBy?.kind === "no_catalog") {
        stopped = true;
        warn(`valor de mercado: ${summary.stoppedBy.message}`);
      }
      return summary.matched.version + summary.matched.family;
    } catch (error) {
      stopped = true;
      warn(`valor de mercado: ${describeError(error)}`);
      return 0;
    }
  };
}

async function runTrackedSteps(
  startedAt: Date,
  now: () => Date,
  errors: RunError[],
): Promise<{ lotsUpdated: number; resultsRecorded: number; alertsCreated: number }> {
  let lotsUpdated = 0;
  let resultsRecorded = 0;
  try {
    lotsUpdated = await syncTrackedLots(startedAt);
    const results = await recordTrackedResults(now());
    resultsRecorded = results.recorded;
    for (const { lotId, error } of results.failures) {
      errors.push({ url: `(resultado do lote ${lotId})`, error: describeError(error) });
    }
  } catch (error) {
    errors.push({ url: "(lotes)", error: describeError(error) });
  }

  let alertsCreated = 0;
  try {
    alertsCreated = await createAlerts(now());
  } catch (error) {
    errors.push({ url: "(alertas)", error: describeError(error) });
  }
  return { lotsUpdated, resultsRecorded, alertsCreated };
}

async function runMaintenanceSteps(
  isTrackedOnly: boolean,
  now: () => Date,
  warn: (msg: string) => void,
): Promise<{ maintenance: RetentionSummary; engineQuality: EngineQualityRefreshSummary | null }> {
  const maintenance: RetentionSummary = { rawPruned: 0, runsDeleted: 0 };
  if (isTrackedOnly) return { maintenance, engineQuality: null };

  let resolvedMaintenance = maintenance;
  try {
    resolvedMaintenance = await pruneCatalogStorage(now());
  } catch (error) {
    warn(`manutenção do catálogo: ${describeError(error)}`);
  }
  let engineQuality: EngineQualityRefreshSummary | null = null;
  try {
    engineQuality = await refreshEngineQualitySnapshot(now());
  } catch (error) {
    warn(`backtest do motor: ${describeError(error)}`);
  }
  return { maintenance: resolvedMaintenance, engineQuality };
}

/**
 * Uma execução do coletor (docs/PLANO-COLETA.md §3, D-37): todas as fontes **em paralelo**, cada uma isolada (falha
 * de uma não para as outras) e com o seu registro em `collector_runs`; depois, **uma vez**, os passos que valem para o
 * catálogo inteiro: lance e resultado dos lotes ligados e alertas dos monitores.
 */
export async function runCollection({
  sources,
  mode = "full",
  maxVisits = 400,
  createFetcher = (_source, deadline) => createPoliteFetcher({ deadline }),
  budgetMs = DEFAULT_BUDGET_MS,
  now = () => new Date(),
  fipe,
}: RunOptions): Promise<CollectionSummary> {
  const startedAt = now();
  const isTrackedOnly = mode === "tracked";
  const catalog = resolveCatalog(mode, fipe);
  await closeStaleRuns(startedAt);

  const place = loadPlaceLookup().then(
    (lookup): PlaceLoad => ({ ok: true, lookup }),
    (error: unknown): PlaceLoad => ({ ok: false, error }),
  );
  const regions = loadActiveRegions().catch((): RegionConfig[] => [DEFAULT_REGION]);
  const errors: RunError[] = [];
  const warnings: string[] = [];
  const warn = (message: string) => {
    warnings.push(message);
    console.warn(`aviso: ${message}`);
  };

  // Valor de mercado (D-51): importa a tabela FIPE faltante antes do pico das fontes para evitar disputa de conexão.
  const fipeImports = await prepareFipeCatalog(catalog, fipe, startedAt, warn);
  const deadline = now().getTime() + budgetMs;
  const poolSize = env.DB_POOL_MAX ?? 5;
  const enrichDuringConcurrency = Math.max(1, Math.min(3, Math.floor(poolSize / 3)));
  const enrichTailConcurrency = Math.max(1, Math.min(8, poolSize - 1));
  const enrich = createFipeEnricher(catalog, now, warn);

  const [runs, matchedDuring] = await Promise.all([
    Promise.all(
      sources.map((source) =>
        collectSource({
          source,
          mode,
          fetcher: createFetcher(source, deadline),
          maxVisits,
          deadline,
          place,
          regions,
          now,
        }),
      ),
    ),
    isTrackedOnly ? Promise.resolve(0) : enrich(deadline, enrichDuringConcurrency),
  ]);
  const marketValuesMatched = isTrackedOnly
    ? 0
    : matchedDuring + (await enrich(now().getTime() + FIPE_TAIL_MS, enrichTailConcurrency));

  const { lotsUpdated, resultsRecorded, alertsCreated } = await runTrackedSteps(startedAt, now, errors);
  const summaries = await Promise.all(runs.map((run) => run.finish({ errors, alertsCreated, finishedAt: now() })));
  const { maintenance, engineQuality } = await runMaintenanceSteps(isTrackedOnly, now, warn);

  const failed = errors.length > 0 || summaries.some((summary) => summary.status === "failed");
  return {
    mode,
    status: failed ? "failed" : "succeeded",
    sources: summaries,
    lotsUpdated,
    resultsRecorded,
    alertsCreated,
    marketValuesMatched,
    fipeImports,
    maintenance,
    engineQuality,
    warnings,
    errors: errors.slice(0, MAX_ERROR_SAMPLES),
  };
}

/**
 * Fecha como falha as execuções que ficaram "running": o job foi morto antes de gravar o fim (ex.: uma fonte travada
 * segurou a coleta até o limite do GitHub). Sem isso o app mostraria uma coleta eternamente em andamento.
 */
async function closeStaleRuns(startedAt: Date) {
  await db.collectorRun.updateMany({
    where: { status: "running", startedAt: { lt: new Date(startedAt.getTime() - STALE_RUN_MS) } },
    data: {
      status: "failed",
      finishedAt: startedAt,
      errors: [{ url: "(execução)", error: "interrompida antes do fim (tempo do job esgotado)" }],
    },
  });
}
