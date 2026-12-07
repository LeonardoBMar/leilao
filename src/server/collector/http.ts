import "server-only";

import type { FetchOutcome, SourceHttp } from "@/sources/types";

import { headerString, pinnedRequest } from "../pinned-http";
import {
  type DnsLookupFn,
  type ResolvedPublicUrl,
  resolvePublicUrl,
  type UrlGuardError,
  validatePublicUrlSyntax,
} from "../url-guard";
import { formatFetchError } from "./http-error";
import { installExtraCaCertificates } from "./tls";

export const COLLECTOR_USER_AGENT = "LeilaoTracker/1.0 (+https://github.com/LeonardoBMar/leilao)";

export type PoliteFetcher = SourceHttp & {
  /** Requisições feitas até agora, contando novas tentativas. */
  readonly requests: number;
  /**
   * A última resposta foi falha do site (`isSiteFailure`): rede, tempo esgotado, recusa ou erro do servidor. Conta para
   * a parada por falhas seguidas (D-41); página que veio mas não serve (outro anúncio, formato novo) não conta.
   */
  readonly siteFailing: boolean;
  /** Zera `siteFailing` antes de visitar outro anúncio (evita vazar falha HTTP da visita anterior). */
  resetSiteFailing: () => void;
};

type Request = { url: string; form?: Readonly<Record<string, string>> };

type Options = {
  /** Intervalo mínimo entre requisições (a mesma fonte): padrão 1 s. */
  minIntervalMs?: number;
  timeoutMs?: number;
  maxAttempts?: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  lookupHost?: DnsLookupFn;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  /** Limite máximo do corpo da resposta em bytes (padrão 10 MB). */
  maxBytes?: number;
  /**
   * Fim do tempo da execução (ms desde a época, no relógio de `now`). Depois dele nenhuma requisição sai, nem nova
   * tentativa: a resposta é uma falha na hora. Uma fonte fora do ar não segura a coleta inteira até o job ser morto.
   */
  deadline?: number;
};

export const DEADLINE_ERROR = "tempo da execução esgotado";
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

/** Falha que indica site fora do ar ou bloqueando o coletor; 404 e 410 dizem respeito só ao anúncio pedido. */
export function isSiteFailure(outcome: FetchOutcome): boolean {
  return !outcome.ok && outcome.status !== 404 && outcome.status !== 410;
}

const RETRY_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
const MAX_RETRY_AFTER_MS = 60_000;

type AttemptOutcome = FetchOutcome & { retryAfterMs?: number; retry: boolean };

type TargetResolver = (
  rawUrl: string,
  dnsTimeoutMs: number,
) => Promise<{ ok: true; target: ResolvedPublicUrl | null } | { ok: false; error: UrlGuardError }>;

type HopState = {
  url: string;
  target: ResolvedPublicUrl | null;
  method: "GET" | "POST";
  body: URLSearchParams | undefined;
};

type HopResult =
  | {
      ok: true;
      status: number;
      location: string | null;
      retryAfterHeader: string | null;
      okText: string | null;
    }
  | { ok: false; outcome: AttemptOutcome; deadlineReached?: true };

const DEFAULT_ACCEPT = "text/html,application/xml,application/json;q=0.9,*/*;q=0.8";

function remainingTimeoutMs(timeoutMs: number, deadline: number, nowMs: number): number {
  return Math.max(1, Math.min(timeoutMs, deadline - nowMs));
}

function deadlineFailure(): AttemptOutcome {
  return { ok: false, status: null, error: DEADLINE_ERROR, retry: false };
}

function mapUrlGuardError(error: UrlGuardError, isRedirect: boolean): AttemptOutcome {
  if (error === "network_error") {
    return { ok: false, status: null, error: "falha na resolução DNS", retry: true };
  }
  return {
    ok: false,
    status: null,
    error: isRedirect
      ? "redirecionamento bloqueado pela política do coletor"
      : "URL bloqueada pela política do coletor",
    retry: false,
  };
}

async function executePinnedHop(
  hop: HopState,
  target: ResolvedPublicUrl,
  opts: { userAgent: string; maxBytes: number; hopTimeoutMs: number; deadline: number; now: () => number },
): Promise<HopResult> {
  const pinned = await pinnedRequest(target, {
    method: hop.method,
    headers: {
      "user-agent": opts.userAgent,
      accept: DEFAULT_ACCEPT,
      ...(hop.body ? { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" } : {}),
    },
    ...(hop.body ? { body: hop.body.toString() } : {}),
    signal: AbortSignal.timeout(opts.hopTimeoutMs),
    maxBytes: opts.maxBytes,
    beforeBody: (resStatus) => (resStatus >= 200 && resStatus < 300 ? "read" : "skip"),
  });
  if (!pinned.ok) {
    if (pinned.kind === "too_large") {
      return {
        ok: false,
        outcome: { ok: false, status: pinned.status, error: "resposta excede o limite de tamanho", retry: false },
      };
    }
    if (opts.now() >= opts.deadline) {
      return { ok: false, outcome: deadlineFailure(), deadlineReached: true };
    }
    return { ok: false, outcome: { ok: false, status: null, error: formatFetchError(pinned.error), retry: true } };
  }
  return {
    ok: true,
    status: pinned.status,
    location: headerString(pinned.headers, "location") || null,
    retryAfterHeader: headerString(pinned.headers, "retry-after") || null,
    okText: pinned.status >= 200 && pinned.status < 300 ? pinned.body : null,
  };
}

async function executeFetchHop(
  hop: HopState,
  opts: {
    fetchImpl: typeof fetch;
    resolveTarget: TargetResolver;
    userAgent: string;
    maxBytes: number;
    hopTimeoutMs: number;
    timeoutMs: number;
    deadline: number;
    now: () => number;
  },
): Promise<HopResult> {
  const response = await opts.fetchImpl(hop.url, {
    method: hop.method,
    headers: { "user-agent": opts.userAgent, accept: DEFAULT_ACCEPT },
    ...(hop.body ? { body: hop.body } : {}),
    redirect: "manual",
    // O tempo da requisição também para no fim da execução.
    signal: AbortSignal.timeout(opts.hopTimeoutMs),
  });
  if (response.url && response.url !== hop.url) {
    const dnsBudget = remainingTimeoutMs(opts.timeoutMs, opts.deadline, opts.now());
    const responseCheck = await opts.resolveTarget(response.url, dnsBudget);
    if (!responseCheck.ok) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, outcome: mapUrlGuardError(responseCheck.error, true) };
    }
  }
  const location = response.headers.get("location");
  const retryAfterHeader = response.headers.get("retry-after");

  if ((REDIRECT_STATUSES.has(response.status) && location) || !response.ok) {
    await response.body?.cancel().catch(() => {});
    return { ok: true, status: response.status, location, retryAfterHeader, okText: null };
  }
  const text = await readTextWithLimit(response, opts.maxBytes);
  if (text === null) {
    return {
      ok: false,
      outcome: { ok: false, status: response.status, error: "resposta excede o limite de tamanho", retry: false },
    };
  }
  return { ok: true, status: response.status, location, retryAfterHeader, okText: text };
}

async function resolveRedirectHop(
  hop: HopState,
  status: number,
  location: string,
  redirects: number,
  opts: { resolveTarget: TargetResolver; timeoutMs: number; deadline: number; now: () => number },
): Promise<{ ok: true; next: HopState } | { ok: false; outcome: AttemptOutcome; deadlineReached?: true }> {
  if (redirects >= MAX_REDIRECTS) {
    return { ok: false, outcome: { ok: false, status, error: "redirecionamentos em excesso", retry: false } };
  }
  let nextUrl: string;
  try {
    nextUrl = new URL(location, hop.url).toString();
  } catch {
    return { ok: false, outcome: mapUrlGuardError("invalid_url", true) };
  }
  if (opts.now() >= opts.deadline) {
    return { ok: false, outcome: deadlineFailure(), deadlineReached: true };
  }
  const resolved = await opts.resolveTarget(nextUrl, remainingTimeoutMs(opts.timeoutMs, opts.deadline, opts.now()));
  if (!resolved.ok) {
    return { ok: false, outcome: mapUrlGuardError(resolved.error, true) };
  }
  const keepMethod = status === 307 || status === 308 || hop.method !== "POST";
  return {
    ok: true,
    next: {
      url: nextUrl,
      target: resolved.target,
      method: keepMethod ? hop.method : "GET",
      body: keepMethod ? hop.body : undefined,
    },
  };
}

/**
 * Acesso educado a uma fonte (docs/PLANO-COLETA.md §3): uma requisição por vez, intervalo mínimo,
 * identificação clara e novas tentativas com espera crescente em falhas temporárias (429, 5xx, rede).
 * 404/410 e outros erros definitivos voltam na hora, sem nova tentativa.
 */
export function createPoliteFetcher({
  minIntervalMs = 1_000,
  timeoutMs = 20_000,
  maxAttempts = 3,
  maxBytes = DEFAULT_MAX_BYTES,
  userAgent = COLLECTOR_USER_AGENT,
  fetchImpl = fetch,
  lookupHost,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  random = Math.random,
  deadline = Number.POSITIVE_INFINITY,
}: Options = {}): PoliteFetcher {
  if (fetchImpl === fetch) installExtraCaCertificates();
  const usePinnedHttp = fetchImpl === fetch;
  const shouldResolveDns = lookupHost !== undefined || usePinnedHttp;
  let lastRequestAt = Number.NEGATIVE_INFINITY;
  let requests = 0;
  let siteFailing = false;
  let deadlineReached = false;

  const markDeadline = (): AttemptOutcome => {
    deadlineReached = true;
    return deadlineFailure();
  };

  const resolveTarget: TargetResolver = async (rawUrl, dnsTimeoutMs) => {
    const syntax = validatePublicUrlSyntax(rawUrl);
    if (!syntax.ok) return { ok: false, error: syntax.error };
    if (!shouldResolveDns) return { ok: true, target: null };
    const resolved = await resolvePublicUrl(rawUrl, lookupHost, dnsTimeoutMs);
    return resolved.ok ? { ok: true, target: resolved.value } : { ok: false, error: resolved.error };
  };

  async function prepareInitialHop(
    url: string,
    form?: Request["form"],
  ): Promise<{ ok: true; hop: HopState } | { ok: false; outcome: AttemptOutcome }> {
    const initialSyntax = validatePublicUrlSyntax(url);
    if (!initialSyntax.ok) return { ok: false, outcome: mapUrlGuardError(initialSyntax.error, false) };
    if (deadlineReached || now() >= deadline) return { ok: false, outcome: markDeadline() };

    const wait = lastRequestAt + minIntervalMs - now();
    if (wait > 0) {
      if (now() + wait >= deadline) return { ok: false, outcome: markDeadline() };
      await sleep(wait);
    }
    if (now() >= deadline) return { ok: false, outcome: markDeadline() };

    const resolved = await resolveTarget(url, remainingTimeoutMs(timeoutMs, deadline, now()));
    if (!resolved.ok) return { ok: false, outcome: mapUrlGuardError(resolved.error, false) };
    if (now() >= deadline) return { ok: false, outcome: markDeadline() };

    return {
      ok: true,
      hop: {
        url,
        target: resolved.target,
        method: form ? "POST" : "GET",
        body: form ? new URLSearchParams(form) : undefined,
      },
    };
  }

  async function attempt({ url, form }: Request): Promise<AttemptOutcome> {
    const initial = await prepareInitialHop(url, form);
    if (!initial.ok) return initial.outcome;

    lastRequestAt = now();
    requests++;
    try {
      let hop = initial.hop;
      for (let redirects = 0; ; redirects++) {
        if (now() >= deadline) return markDeadline();
        const hopTimeoutMs = remainingTimeoutMs(timeoutMs, deadline, now());
        const res =
          usePinnedHttp && hop.target !== null
            ? await executePinnedHop(hop, hop.target, { userAgent, maxBytes, hopTimeoutMs, deadline, now })
            : await executeFetchHop(hop, {
                fetchImpl,
                resolveTarget,
                userAgent,
                maxBytes,
                hopTimeoutMs,
                timeoutMs,
                deadline,
                now,
              });
        if (!res.ok) return res.deadlineReached ? markDeadline() : res.outcome;
        if (REDIRECT_STATUSES.has(res.status) && res.location) {
          const redirected = await resolveRedirectHop(hop, res.status, res.location, redirects, {
            resolveTarget,
            timeoutMs,
            deadline,
            now,
          });
          if (!redirected.ok) return redirected.deadlineReached ? markDeadline() : redirected.outcome;
          hop = redirected.next;
          continue;
        }
        if (res.okText !== null) return { ok: true, text: res.okText, retry: false };
        return {
          ok: false,
          status: res.status,
          error: `HTTP ${res.status}`,
          retry: RETRY_STATUSES.has(res.status),
          retryAfterMs: parseRetryAfter(res.retryAfterHeader, now()),
        };
      }
    } catch (error) {
      return now() >= deadline
        ? markDeadline()
        : { ok: false, status: null, error: formatFetchError(error), retry: true };
    }
  }

  async function send(request: Request): Promise<FetchOutcome> {
    for (let tryNumber = 1; ; tryNumber++) {
      const { retry, retryAfterMs, ...outcome } = await attempt(request);
      if (outcome.ok || !retry || tryNumber >= maxAttempts) {
        siteFailing = isSiteFailure(outcome);
        return outcome;
      }
      const jitter = 0.8 + random() * 0.4;
      const baseDelay = retryAfterMs ?? Math.round(2 ** tryNumber * 1_000 * jitter);
      const delay = Math.min(baseDelay, MAX_RETRY_AFTER_MS);
      if (now() + delay >= deadline) {
        deadlineReached = true;
        const expired: FetchOutcome = { ok: false, status: null, error: DEADLINE_ERROR };
        siteFailing = isSiteFailure(expired);
        return expired;
      }
      await sleep(delay);
    }
  }

  return {
    get requests() {
      return requests;
    },
    get siteFailing() {
      return siteFailing;
    },
    resetSiteFailing() {
      siteFailing = false;
    },
    get: (url) => send({ url }),
    // Consulta de leitura (ex.: situação de vários lotes de uma vez): mesmas regras de ritmo e de novas tentativas.
    post: (url, form) => send({ url, form }),
  };
}

function parseRetryAfter(value: string | null, nowMs: number): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const dateMs = Date.parse(value);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - nowMs) : undefined;
}

/** Lê a resposta como UTF-8 respeitando `maxBytes`; devolve `null` e cancela o stream se ultrapassar. */
async function readTextWithLimit(response: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    return Buffer.byteLength(text, "utf8") <= maxBytes ? text : null;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const decoder = new TextDecoder();
  return chunks.map((chunk, index) => decoder.decode(chunk, { stream: index < chunks.length - 1 })).join("");
}
