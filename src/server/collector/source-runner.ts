import "server-only";

import { planVisits } from "@/domain/listings/collect";
import type { RegionConfig } from "@/domain/listings/region";
import { err, ok, type Result } from "@/lib/result";
import { listingContractProblems } from "@/sources/shared/contract";
import type { SourceAdapter } from "@/sources/types";

import { db } from "../db";
import { DEADLINE_ERROR, type PoliteFetcher } from "./http";
import {
  findDueVisits,
  findKnownIds,
  findStoredRaw,
  findTrackedVisits,
  hasOpenListings,
  markGone,
  markSeen,
  type PlaceLookup,
  recordCheckFailure,
  saveListing,
} from "./store";

export const MAX_ERROR_SAMPLES = 20;
/**
 * Falhas seguidas **do site** (rede, tempo, recusa, 5xx) que param a fonte nesta execução: o site caiu ou bloqueou o
 * coletor, não vale insistir. Anúncio que falha com a página em mãos (outro anúncio, formato novo) não conta e zera a
 * sequência, porque prova que o site responde.
 */
const MAX_CONSECUTIVE_FAILURES = 10;
/** Falhas seguidas de formato/contrato sem nenhum anúncio gravado indicam quebra de layout da fonte. */
const MAX_CONSECUTIVE_PARSE_FAILURES = 20;
const SYSTEMIC_FAILURE_MIN_VISITS = 10;

export type RunError = { url: string; error: string };
export type CollectionMode = "full" | "tracked";

export type SourceRunSummary = {
  runId: string;
  sourceId: string;
  /** `skipped`: fonte pausada (`sources.active = false`). `idle`: ativa, mas sem acompanhados no modo `tracked`. */
  status: "succeeded" | "failed" | "skipped" | "idle";
  requests: number;
  discovered: number;
  created: number;
  updated: number;
  failed: number;
  errors: RunError[];
};

/** Municípios carregados uma vez para todas as fontes; a falha vira erro registrado de cada fonte. */
export type PlaceLoad = { ok: true; lookup: PlaceLookup } | { ok: false; error: unknown };

type FinishInput = { errors: readonly RunError[]; alertsCreated: number; finishedAt: Date };
export type SourceRun = { finish: (common: FinishInput) => Promise<SourceRunSummary> };

type Counters = { discovered: number; created: number; updated: number; failed: number };
type Visit = { externalId: string; reason: "due" | "new" };

/** Texto do erro para `collector_runs.errors`: nunca vazio (alguns erros do banco vêm sem mensagem). */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = "code" in error && typeof error.code === "string" ? ` [${error.code}]` : "";
  const message = error.message.trim().split("\n").filter(Boolean).at(-1) ?? "";
  return `${message || error.name}${code}`.slice(0, 500);
}

/**
 * Coleta de uma fonte: descoberta → marca vistos → anúncios ligados a lotes + revisitas vencidas + anúncios novos →
 * baixa, confere o contrato e grava. Nunca lança: erro inesperado vira falha registrada da fonte.
 */
export async function collectSource(input: {
  source: SourceAdapter;
  mode: CollectionMode;
  fetcher: PoliteFetcher;
  maxVisits: number;
  deadline: number;
  place: Promise<PlaceLoad>;
  regions: Promise<RegionConfig[]>;
  now: () => Date;
}): Promise<SourceRun> {
  const { source, mode, fetcher, maxVisits, deadline, place, regions, now } = input;
  const errors: RunError[] = [];
  const counters: Counters = { discovered: 0, created: 0, updated: 0, failed: 0 };
  const fail = (url: string, error: string) => {
    counters.failed++;
    if (errors.length < MAX_ERROR_SAMPLES) errors.push({ url, error });
  };

  let runId = "";
  let skipped = false;
  let idle = false;
  let discoveryFailed = false;
  try {
    const supportsFinalPrice = source.supportsFinalPrice ?? true;
    const row = await db.source.upsert({
      where: { id: source.id },
      create: { id: source.id, name: source.name, baseUrl: source.baseUrl, supportsFinalPrice },
      update: { supportsFinalPrice },
      select: { active: true },
    });
    skipped = !row.active;
    if (!skipped) {
      const sourceLimit = Math.min(maxVisits, source.maxVisitsPerRun ?? maxVisits);
      const trackedOnlyVisits = mode === "tracked" ? await findTrackedVisits(source.id, now(), sourceLimit) : null;
      if (trackedOnlyVisits !== null && trackedOnlyVisits.length === 0) {
        idle = true;
      } else {
        // Modo `tracked` não grava em `collector_runs` para não mascarar falhas ou zerar `discovered` da coleta `full` (D-100).
        if (mode === "full") {
          const run = await db.collectorRun.create({
            data: { sourceId: source.id, startedAt: now() },
            select: { id: true },
          });
          runId = run.id;
        }
        const [places, activeRegions] = await Promise.all([place, regions]);
        if (!places.ok) throw places.error;
        discoveryFailed = await collectListings({
          source,
          trackedOnlyVisits,
          fetcher,
          maxVisits: sourceLimit,
          deadline,
          place: places.lookup,
          regions: activeRegions,
          now,
          fail,
          counters,
        });
      }
    }
  } catch (error) {
    fail("(execução)", describeError(error));
    discoveryFailed = true;
  }

  return {
    async finish(common) {
      const base = { runId, sourceId: source.id, requests: fetcher.requests, errors, ...counters };
      if (skipped) return { ...base, status: "skipped" };
      if (idle) return { ...base, status: "idle" };
      for (const { url, error } of common.errors) {
        if (errors.length < MAX_ERROR_SAMPLES) errors.push({ url, error });
      }
      const systemicParseFailure =
        counters.failed >= SYSTEMIC_FAILURE_MIN_VISITS &&
        ((counters.created === 0 && counters.updated === 0) || counters.failed > counters.created + counters.updated);
      const status =
        discoveryFailed || systemicParseFailure || common.errors.length > 0 || (mode === "full" && runId === "")
          ? "failed"
          : "succeeded";
      if (runId !== "") {
        await db.collectorRun.update({
          where: { id: runId },
          data: {
            status,
            finishedAt: common.finishedAt,
            requests: fetcher.requests,
            errors,
            alertsCreated: common.alertsCreated,
            ...counters,
          },
        });
      }
      return { ...base, errors, status };
    },
  };
}

async function prepareVisits(input: {
  source: SourceAdapter;
  trackedOnlyVisits: readonly { externalId: string; url: string }[] | null;
  fetcher: PoliteFetcher;
  maxVisits: number;
  now: () => Date;
  fail: (url: string, error: string) => void;
  counters: Counters;
}): Promise<{ listReadAt: Date | null; discoveryIncomplete: boolean; visits: Visit[] }> {
  const { source, trackedOnlyVisits, fetcher, maxVisits, now, fail, counters } = input;
  if (trackedOnlyVisits !== null) {
    return {
      listReadAt: null,
      discoveryIncomplete: false,
      visits: trackedOnlyVisits.map((item) => ({ externalId: item.externalId, reason: "due" as const })),
    };
  }
  const discovery = await source.discover(fetcher, now());
  for (const { url, error } of discovery.errors) fail(url, error);
  counters.discovered = discovery.listings.length;
  const emptyWithOpen = discovery.complete && discovery.listings.length === 0 && (await hasOpenListings(source.id));
  if (emptyWithOpen) fail("(descoberta)", "nenhum anúncio encontrado com abertos existentes no catálogo");

  const knownIds = await findKnownIds(
    source.id,
    discovery.listings.map((item) => item.externalId),
  );
  const seenAt = now();
  await markSeen(source.id, [...knownIds], seenAt);
  const [trackedDue, regularDue] = await Promise.all([
    findTrackedVisits(source.id, now(), maxVisits),
    findDueVisits(source.id, now(), maxVisits),
  ]);
  return {
    // Com a lista completa (e sem descoberta vazia suspeita), "não visto agora" significa "saiu da lista" (`goneStatus`).
    listReadAt: discovery.complete && !emptyWithOpen ? seenAt : null,
    discoveryIncomplete: !discovery.complete || emptyWithOpen,
    visits: planVisits({
      due: [...trackedDue, ...regularDue],
      discovered: discovery.listings,
      knownIds,
      budget: maxVisits,
    }),
  };
}

function stopReason(
  nowMs: number,
  deadline: number,
  streaks: { site: number; parse: number; unexpected: number },
  counters: Counters,
): string | null {
  if (nowMs >= deadline) return DEADLINE_ERROR;
  if (streaks.site >= MAX_CONSECUTIVE_FAILURES) return `${MAX_CONSECUTIVE_FAILURES} falhas seguidas`;
  if (streaks.unexpected >= MAX_CONSECUTIVE_FAILURES) return `${MAX_CONSECUTIVE_FAILURES} falhas inesperadas seguidas`;
  if (streaks.parse >= MAX_CONSECUTIVE_PARSE_FAILURES && counters.created === 0 && counters.updated === 0) {
    return `${MAX_CONSECUTIVE_PARSE_FAILURES} falhas seguidas de formato`;
  }
  return null;
}

type VisitStepResult =
  | { kind: "saved"; saved: "created" | "updated" | "skipped" }
  | { kind: "deadline" }
  | { kind: "failed"; failureType: "site" | "parse" | "unexpected"; error: string };

async function runVisitStep(
  source: SourceAdapter,
  fetcher: PoliteFetcher,
  externalId: string,
  context: Parameters<typeof saveListing>[2],
  listReadAt: Date | null,
): Promise<VisitStepResult> {
  fetcher.resetSiteFailing();
  try {
    const outcome = await visitListing(source, fetcher, externalId, context, listReadAt);
    if (outcome.ok) return { kind: "saved", saved: outcome.value };
    if (outcome.error === DEADLINE_ERROR) return { kind: "deadline" };
    return {
      kind: "failed",
      failureType: fetcher.siteFailing ? "site" : "parse",
      error: outcome.error,
    };
  } catch (error) {
    return { kind: "failed", failureType: "unexpected", error: describeError(error) };
  }
}

/** Devolve `true` se a descoberta não leu a lista inteira (a execução fica como falha). */
async function collectListings(input: {
  source: SourceAdapter;
  trackedOnlyVisits: readonly { externalId: string; url: string }[] | null;
  fetcher: PoliteFetcher;
  maxVisits: number;
  deadline: number;
  place: PlaceLookup;
  regions: readonly RegionConfig[];
  now: () => Date;
  fail: (url: string, error: string) => void;
  counters: Counters;
}): Promise<boolean> {
  const { source, fetcher, deadline, place, regions, now, fail, counters } = input;
  const { listReadAt, discoveryIncomplete, visits } = await prepareVisits(input);

  const streaks = { site: 0, parse: 0, unexpected: 0 };
  for (const [index, visit] of visits.entries()) {
    const stop = stopReason(now().getTime(), deadline, streaks, counters);
    if (stop) {
      fail("(execução)", `${stop}; ${visits.length - index} anúncios ficaram para a próxima execução`);
      return true;
    }
    const step = await runVisitStep(source, fetcher, visit.externalId, { now: now(), place, regions }, listReadAt);
    if (step.kind === "saved") {
      if (step.saved !== "skipped") counters[step.saved]++;
      streaks.site = 0;
      streaks.parse = 0;
      streaks.unexpected = 0;
      continue;
    }
    if (step.kind === "deadline") {
      fail("(execução)", `${DEADLINE_ERROR}; ${visits.length - index} anúncios ficaram para a próxima execução`);
      return true;
    }
    streaks.site = step.failureType === "site" ? streaks.site + 1 : 0;
    streaks.parse = step.failureType === "parse" ? streaks.parse + 1 : 0;
    streaks.unexpected = step.failureType === "unexpected" ? streaks.unexpected + 1 : 0;
    fail(source.listingUrl(visit.externalId), step.error);
    if (visit.reason === "due") await recordCheckFailure(source.id, visit.externalId, now());
  }
  return discoveryIncomplete;
}

/**
 * Baixa, lê, confere e grava um anúncio. Falha esperada volta como valor; erro inesperado lança. Também usada pela
 * carga avulsa de encerrados (`backfill.ts`), para gravar pelo mesmo caminho da coleta.
 */
export async function visitListing(
  source: SourceAdapter,
  fetcher: PoliteFetcher,
  externalId: string,
  context: Parameters<typeof saveListing>[2],
  listReadAt: Date | null,
): Promise<Result<"created" | "updated" | "skipped">> {
  const stored = source.usesStoredRaw ? await findStoredRaw(source.id, externalId) : null;
  const fetched = await source.fetchListing(fetcher, externalId, context.now, stored);
  // Página fora do ar de anúncio encerrado ou fora da lista da fonte: desfecho, não falha (goneStatus).
  // Quando a URL redireciona para outro anúncio (301), o id pedido foi substituído: fecha se já existir ou ignora se for novo no sitemap.
  if (!fetched.ok && fetched.gone) {
    if (await markGone(source.id, externalId, context.now, listReadAt, fetched.redirected === true)) {
      return ok("updated");
    }
    if (fetched.redirected) return ok("skipped");
  }
  if (!fetched.ok) return err(fetched.error);
  // O anúncio precisa ser o pedido e cumprir o contrato comum; senão vira falha, nunca dado errado no catálogo.
  const problems = listingContractProblems(fetched.value, { externalId, url: source.listingUrl(externalId) });
  if (problems.length > 0) return err(problems.join("; "));
  return ok(await saveListing(source.id, fetched.value, context));
}
