import { describe, expect, it } from "vitest";

import { createPoliteFetcher, DEADLINE_ERROR } from "./http";

/** Relógio e espera falsos: `sleep` só avança o relógio e registra quanto esperou. */
function fakeClock() {
  let time = 0;
  const waits: number[] = [];
  return {
    now: () => time,
    sleep: (ms: number) => {
      waits.push(ms);
      time += ms;
      return Promise.resolve();
    },
    waits,
  };
}

function fakeFetch(responses: (Response | Error)[]) {
  const calls: { url: string; userAgent: string | null; method: string | undefined; body: string | null }[] = [];
  const impl: typeof fetch = (input, init) => {
    calls.push({
      url: String(input),
      userAgent: new Headers(init?.headers).get("user-agent"),
      method: init?.method,
      body: init?.body instanceof URLSearchParams ? init.body.toString() : null,
    });
    const next = responses.shift();
    if (!next) throw new Error("sem resposta preparada");
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  return { impl, calls };
}

describe("createPoliteFetcher", () => {
  it("identifica o coletor e respeita o intervalo mínimo entre requisições", async () => {
    const clock = fakeClock();
    const { impl, calls } = fakeFetch([new Response("a"), new Response("b")]);
    const fetcher = createPoliteFetcher({ fetchImpl: impl, sleep: clock.sleep, now: clock.now, minIntervalMs: 1_000 });

    expect(await fetcher.get("https://fonte/1")).toEqual({ ok: true, text: "a" });
    expect(await fetcher.get("https://fonte/2")).toEqual({ ok: true, text: "b" });
    expect(clock.waits).toEqual([1_000]);
    expect(calls[0]?.userAgent).toMatch(/^LeilaoTracker\//);
    expect(fetcher.requests).toBe(2);
  });

  it("tenta de novo em 503 e erro de rede, com espera crescente", async () => {
    const clock = fakeClock();
    const { impl } = fakeFetch([new Response("", { status: 503 }), new Error("ECONNRESET"), new Response("ok")]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
      random: () => 0.5,
    });

    expect(await fetcher.get("https://fonte/1")).toEqual({ ok: true, text: "ok" });
    expect(clock.waits).toEqual([2_000, 4_000]);
    expect(fetcher.requests).toBe(3);
  });

  it("aplica jitter leve no backoff exponencial e segue Retry-After em HTTP-date", async () => {
    const clock = fakeClock();
    const { impl } = fakeFetch([
      new Response("", { status: 503 }),
      new Response("", { status: 429, headers: { "retry-after": "Thu, 01 Jan 1970 00:00:05 GMT" } }),
      new Response("ok"),
    ]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
      random: () => 0,
    });

    await fetcher.get("https://fonte/1");
    expect(clock.waits).toEqual([1_600, 3_400]);
  });

  it("segue o Retry-After do 429", async () => {
    const clock = fakeClock();
    const { impl } = fakeFetch([
      new Response("", { status: 429, headers: { "retry-after": "7" } }),
      new Response("ok"),
    ]);
    const fetcher = createPoliteFetcher({ fetchImpl: impl, sleep: clock.sleep, now: clock.now, minIntervalMs: 0 });

    await fetcher.get("https://fonte/1");
    expect(clock.waits).toEqual([7_000]);
  });

  it("404 volta na hora, sem nova tentativa", async () => {
    const clock = fakeClock();
    const { impl } = fakeFetch([new Response("", { status: 404 })]);
    const fetcher = createPoliteFetcher({ fetchImpl: impl, sleep: clock.sleep, now: clock.now });

    expect(await fetcher.get("https://fonte/1")).toEqual({ ok: false, status: 404, error: "HTTP 404" });
    expect(fetcher.requests).toBe(1);
  });

  it("`siteFailing` diz se a última resposta foi falha do site (rede, recusa, 5xx), não 404 nem página que veio", async () => {
    const clock = fakeClock();
    const { impl } = fakeFetch([
      new Response("", { status: 403 }),
      new Response("ok"),
      new Error("ETIMEDOUT"),
      new Response("", { status: 404 }),
    ]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
      maxAttempts: 1,
    });

    expect(fetcher.siteFailing).toBe(false);
    const states = [];
    for (let index = 0; index < 4; index++) {
      await fetcher.get(`https://fonte/${index}`);
      states.push(fetcher.siteFailing);
    }
    expect(states).toEqual([true, false, true, false]);
    fetcher.resetSiteFailing();
    expect(fetcher.siteFailing).toBe(false);
  });

  it("desiste depois do número máximo de tentativas", async () => {
    const clock = fakeClock();
    const { impl } = fakeFetch([new Response("", { status: 500 }), new Response("", { status: 500 })]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
      maxAttempts: 2,
    });

    expect(await fetcher.get("https://fonte/1")).toEqual({ ok: false, status: 500, error: "HTTP 500" });
  });

  it("depois do fim do tempo da execução não faz requisição nem nova tentativa", async () => {
    const clock = fakeClock();
    const { impl, calls } = fakeFetch([new Error("fetch failed"), new Response("ok")]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
      deadline: 1_000,
    });

    // A primeira tentativa sai; a espera de 2 s passa do fim e a segunda não sai nem dorme.
    expect(await fetcher.get("https://fonte/1")).toEqual({ ok: false, status: null, error: DEADLINE_ERROR });
    expect(await fetcher.get("https://fonte/2")).toEqual({ ok: false, status: null, error: DEADLINE_ERROR });
    expect(calls).toHaveLength(1);
    expect(clock.waits).toEqual([]);
    expect(fetcher.requests).toBe(1);
  });

  it("POST de formulário segue o mesmo ritmo e as mesmas novas tentativas", async () => {
    const clock = fakeClock();
    const { impl, calls } = fakeFetch([new Response("a"), new Response("", { status: 503 }), new Response("{}")]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 1_000,
      random: () => 0.5,
    });

    await fetcher.get("https://fonte/lista");
    expect(await fetcher.post("https://fonte/consulta", { lotes: "1-2-", lote: "" })).toEqual({ ok: true, text: "{}" });
    expect(calls.map(({ method, body }) => [method, body])).toEqual([
      ["GET", null],
      ["POST", "lotes=1-2-&lote="],
      ["POST", "lotes=1-2-&lote="],
    ]);
    expect(clock.waits).toEqual([1_000, 2_000]);
    expect(fetcher.requests).toBe(3);
  });

  it("rejeita resposta que excede maxBytes sem consumir memória ilimitada", async () => {
    const clock = fakeClock();
    const { impl } = fakeFetch([
      new Response("x".repeat(20), { headers: { "content-length": "20" } }),
      new Response("y".repeat(25)),
    ]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
      maxBytes: 10,
    });

    expect(await fetcher.get("https://fonte/grande-header")).toEqual({
      ok: false,
      status: 200,
      error: "resposta excede o limite de tamanho",
    });
    expect(await fetcher.get("https://fonte/grande-stream")).toEqual({
      ok: false,
      status: 200,
      error: "resposta excede o limite de tamanho",
    });
  });

  it("bloqueia URLs privadas/locais e redirecionamentos para endereços internos", async () => {
    const clock = fakeClock();
    const redirected = new Response("segredo");
    Object.defineProperty(redirected, "url", { value: "http://169.254.169.254/latest/meta-data" });
    const { impl, calls } = fakeFetch([redirected]);
    const fetcher = createPoliteFetcher({ fetchImpl: impl, sleep: clock.sleep, now: clock.now, minIntervalMs: 0 });

    expect(await fetcher.get("http://127.0.0.1:8080/admin")).toEqual({
      ok: false,
      status: null,
      error: "URL bloqueada pela política do coletor",
    });
    expect(await fetcher.get("file:///etc/passwd")).toEqual({
      ok: false,
      status: null,
      error: "URL bloqueada pela política do coletor",
    });
    expect(calls).toHaveLength(0);

    expect(await fetcher.get("https://fonte/redirect")).toEqual({
      ok: false,
      status: null,
      error: "redirecionamento bloqueado pela política do coletor",
    });
    expect(calls).toHaveLength(1);
  });

  it("permite domínios públicos começando com fc/fd, bloqueia IPv6 privados/mapeados e valida redirects antes do salto", async () => {
    const clock = fakeClock();
    const { impl, calls } = fakeFetch([
      new Response("ok-fc"),
      new Response("", { status: 302, headers: { location: "https://fonte/destino" } }),
      new Response("ok-redirect"),
      new Response("", { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } }),
    ]);
    const fetcher = createPoliteFetcher({ fetchImpl: impl, sleep: clock.sleep, now: clock.now, minIntervalMs: 0 });

    expect(await fetcher.get("https://fcleiloes.com.br/lotes")).toEqual({ ok: true, text: "ok-fc" });
    expect(await fetcher.get("http://[::]/")).toEqual({
      ok: false,
      status: null,
      error: "URL bloqueada pela política do coletor",
    });
    expect(await fetcher.get("http://[::ffff:127.0.0.1]/admin")).toEqual({
      ok: false,
      status: null,
      error: "URL bloqueada pela política do coletor",
    });
    expect(await fetcher.get("http://[fc00::1]/")).toEqual({
      ok: false,
      status: null,
      error: "URL bloqueada pela política do coletor",
    });

    expect(await fetcher.get("https://fonte/origem")).toEqual({ ok: true, text: "ok-redirect" });
    expect(await fetcher.get("https://fonte/ssrf")).toEqual({
      ok: false,
      status: null,
      error: "redirecionamento bloqueado pela política do coletor",
    });
    expect(calls.map((c) => c.url)).toEqual([
      "https://fcleiloes.com.br/lotes",
      "https://fonte/origem",
      "https://fonte/destino",
      "https://fonte/ssrf",
    ]);
  });

  it("valida DNS antes do salto de redirecionamento e bloqueia hostnames que resolvem para IP privado", async () => {
    const clock = fakeClock();
    const { impl, calls } = fakeFetch([
      new Response("", { status: 302, headers: { location: "http://metadata.nip.io/latest/meta-data" } }),
    ]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      lookupHost: async (host) =>
        host === "metadata.nip.io"
          ? [{ address: "169.254.169.254", family: 4 }]
          : [{ address: "93.184.216.34", family: 4 }],
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
    });

    expect(await fetcher.get("https://leilao.example/redirect-dns")).toEqual({
      ok: false,
      status: null,
      error: "redirecionamento bloqueado pela política do coletor",
    });
    expect(calls.map((c) => c.url)).toEqual(["https://leilao.example/redirect-dns"]);
  });

  it("retenta falha transitória de DNS em vez de classificar como bloqueio anti-SSRF e respeita deadline antes do DNS", async () => {
    const clock = fakeClock();
    let dnsAttempts = 0;
    const { impl } = fakeFetch([new Response("recuperado")]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      lookupHost: async () => {
        dnsAttempts += 1;
        if (dnsAttempts === 1) throw new Error("EAI_AGAIN");
        return [{ address: "93.184.216.34", family: 4 }];
      },
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
      random: () => 0.5,
    });

    expect(await fetcher.get("https://leilao.example/dns-flaky")).toEqual({ ok: true, text: "recuperado" });
    expect(dnsAttempts).toBe(2);
    expect(clock.waits).toEqual([2_000]);

    let lookupAfterDeadline = 0;
    const expired = createPoliteFetcher({
      fetchImpl: impl,
      lookupHost: async () => {
        lookupAfterDeadline += 1;
        return [{ address: "93.184.216.34", family: 4 }];
      },
      sleep: clock.sleep,
      now: () => 10_000,
      deadline: 5_000,
    });
    expect(await expired.get("https://leilao.example/expired")).toEqual({
      ok: false,
      status: null,
      error: DEADLINE_ERROR,
    });
    expect(lookupAfterDeadline).toBe(0);
  });

  it("inclui o código e a mensagem de `error.cause` quando o fetch falha na camada de rede/TLS", async () => {
    const clock = fakeClock();
    const cause = Object.assign(new Error("unable to verify the first certificate"), {
      code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    });
    const networkError = new TypeError("fetch failed", { cause });
    const { impl } = fakeFetch([networkError]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
      maxAttempts: 1,
    });

    expect(await fetcher.get("https://fonte/tls")).toEqual({
      ok: false,
      status: null,
      error: "fetch failed (UNABLE_TO_VERIFY_LEAF_SIGNATURE: unable to verify the first certificate)",
    });
  });

  it("trata AggregateError, cause com mensagem vazia, cause aninhado e truncamento sem quebras de linha", async () => {
    const clock = fakeClock();
    const codeOnly = new TypeError("fetch failed", {
      cause: Object.assign(new Error(""), { code: "ECONNREFUSED" }),
    });
    const aggregate = new TypeError("fetch failed", {
      cause: new AggregateError(
        [
          Object.assign(new Error("connect ECONNREFUSED ::1:443"), { code: "ECONNREFUSED" }),
          Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), { code: "ECONNREFUSED" }),
        ],
        "",
      ),
    });
    const nested = new TypeError("fetch failed", {
      cause: new Error("", { cause: new Error("socket\nhang up") }),
    });
    const verbose = new TypeError("fetch failed", {
      cause: new Error("x".repeat(600)),
    });
    const { impl } = fakeFetch([codeOnly, aggregate, nested, verbose]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
      maxAttempts: 1,
    });

    expect(await fetcher.get("https://fonte/1")).toMatchObject({
      ok: false,
      error: "fetch failed (ECONNREFUSED)",
    });
    expect(await fetcher.get("https://fonte/2")).toMatchObject({
      ok: false,
      error: "fetch failed (connect ECONNREFUSED ::1:443; connect ECONNREFUSED 127.0.0.1:443)",
    });
    expect(await fetcher.get("https://fonte/3")).toMatchObject({
      ok: false,
      error: "fetch failed (socket hang up)",
    });
    const truncated = await fetcher.get("https://fonte/4");
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) {
      expect(truncated.error.length).toBe(500);
      expect(truncated.error.endsWith("…")).toBe(true);
    }
  });

  it("cobre erro com mensagem vazia, AggregateError aninhado, cause string/cíclico e rejeição não-Error", async () => {
    const clock = fakeClock();
    const emptyBaseWithCause = new Error("", { cause: new Error("ECONNRESET") });
    const completelyEmpty = new Error("");
    const nestedAggregate = new TypeError("fetch failed", {
      cause: new AggregateError([new AggregateError([new Error("connect ETIMEDOUT")], "")], ""),
    });
    const stringCause = new TypeError("fetch failed", { cause: "certificate\nexpired" });
    const cyclic = new TypeError("fetch failed");
    cyclic.cause = cyclic;
    const rejectedValues: unknown[] = [
      emptyBaseWithCause,
      completelyEmpty,
      nestedAggregate,
      stringCause,
      cyclic,
      "z".repeat(600),
      Object.create(null),
    ];
    const fetcher = createPoliteFetcher({
      fetchImpl: () => Promise.reject(rejectedValues.shift()),
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
      maxAttempts: 1,
    });

    expect(await fetcher.get("https://fonte/empty-base")).toMatchObject({ ok: false, error: "ECONNRESET" });
    expect(await fetcher.get("https://fonte/empty")).toMatchObject({ ok: false, error: "Error" });
    expect(await fetcher.get("https://fonte/nested-agg")).toMatchObject({
      ok: false,
      error: "fetch failed (connect ETIMEDOUT)",
    });
    expect(await fetcher.get("https://fonte/string-cause")).toMatchObject({
      ok: false,
      error: "fetch failed (certificate expired)",
    });
    expect(await fetcher.get("https://fonte/cyclic")).toMatchObject({ ok: false, error: "fetch failed" });
    const longNonError = await fetcher.get("https://fonte/long-string");
    expect(longNonError.ok).toBe(false);
    if (!longNonError.ok) {
      expect(longNonError.error.length).toBe(500);
      expect(longNonError.error.endsWith("…")).toBe(true);
    }
    expect(await fetcher.get("https://fonte/null-proto")).toMatchObject({ ok: false, error: "erro desconhecido" });
  });

  it("sinaliza DEADLINE_ERROR e encerra chamadas seguintes quando o prazo vence na última tentativa", async () => {
    let time = 1_000;
    let calls = 0;
    const fetcher = createPoliteFetcher({
      fetchImpl: async () => {
        calls += 1;
        time = 5_000;
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      },
      now: () => time,
      deadline: 5_000,
      minIntervalMs: 0,
      maxAttempts: 1,
    });

    expect(await fetcher.get("https://fonte/ultimo-salto")).toEqual({
      ok: false,
      status: null,
      error: "tempo da execução esgotado",
    });
    // Chamada subsequente não tenta rede após o deadline expirar.
    expect(await fetcher.get("https://fonte/proximo")).toEqual({
      ok: false,
      status: null,
      error: "tempo da execução esgotado",
    });
    expect(calls).toBe(1);
  });

  it("bloqueia redirecionamentos para faixas privadas IPv4, IPv6, link-local e IPv4-mapeado sem nova tentativa", async () => {
    const blockedTargets = [
      "http://10.0.0.1/admin",
      "http://172.16.0.10/meta",
      "http://192.168.1.1/router",
      "http://127.0.0.1/local",
      "http://169.254.169.254/latest",
      "http://[::1]/local",
      "http://[fe80::1]/link",
      "http://[::ffff:10.0.0.1]/mapped",
    ];
    for (const target of blockedTargets) {
      const clock = fakeClock();
      const { impl, calls } = fakeFetch([new Response("", { status: 302, headers: { location: target } })]);
      const fetcher = createPoliteFetcher({
        fetchImpl: impl,
        sleep: clock.sleep,
        now: clock.now,
        minIntervalMs: 0,
        maxAttempts: 3,
      });

      expect(await fetcher.get("https://fonte/origem"), target).toEqual({
        ok: false,
        status: null,
        error: "redirecionamento bloqueado pela política do coletor",
      });
      expect(calls).toHaveLength(1);
      expect(fetcher.requests).toBe(1);
      expect(clock.waits).toEqual([]);
    }
  });

  it("interrompe loop de redirecionamentos acima do limite e trata Location ausente ou esquema invalido", async () => {
    const loopResponses = [
      new Response("", { status: 302, headers: { location: "https://fonte/b" } }),
      new Response("", { status: 302, headers: { location: "https://fonte/a" } }),
      new Response("", { status: 302, headers: { location: "https://fonte/b" } }),
      new Response("", { status: 302, headers: { location: "https://fonte/a" } }),
      new Response("", { status: 302, headers: { location: "https://fonte/b" } }),
      new Response("", { status: 302, headers: { location: "https://fonte/a" } }),
    ];
    const loopClock = fakeClock();
    const loopFetch = fakeFetch(loopResponses);
    const loopFetcher = createPoliteFetcher({
      fetchImpl: loopFetch.impl,
      sleep: loopClock.sleep,
      now: loopClock.now,
      minIntervalMs: 0,
      maxAttempts: 3,
    });

    expect(await loopFetcher.get("https://fonte/a")).toEqual({
      ok: false,
      status: 302,
      error: "redirecionamentos em excesso",
    });
    expect(loopFetch.calls).toHaveLength(6);
    expect(loopFetcher.requests).toBe(1);
    expect(loopClock.waits).toEqual([]);

    const edgeClock = fakeClock();
    const edgeFetch = fakeFetch([
      new Response("", { status: 302 }),
      new Response("", { status: 302, headers: { location: "http://[::invalid" } }),
    ]);
    const edgeFetcher = createPoliteFetcher({
      fetchImpl: edgeFetch.impl,
      sleep: edgeClock.sleep,
      now: edgeClock.now,
      minIntervalMs: 0,
      maxAttempts: 1,
    });

    expect(await edgeFetcher.get("https://fonte/sem-location")).toEqual({
      ok: false,
      status: 302,
      error: "HTTP 302",
    });
    expect(await edgeFetcher.get("https://fonte/location-invalida")).toEqual({
      ok: false,
      status: null,
      error: "redirecionamento bloqueado pela política do coletor",
    });
  });

  it("converte POST em GET em 301/302/303 e preserva POST com corpo em 307/308", async () => {
    const clock = fakeClock();
    const { impl, calls } = fakeFetch([
      new Response("", { status: 303, headers: { location: "https://fonte/resultado" } }),
      new Response("ok-get"),
      new Response("", { status: 307, headers: { location: "https://fonte/destino-post" } }),
      new Response("ok-post"),
    ]);
    const fetcher = createPoliteFetcher({
      fetchImpl: impl,
      sleep: clock.sleep,
      now: clock.now,
      minIntervalMs: 0,
    });

    expect(await fetcher.post("https://fonte/busca", { q: "civic" })).toEqual({ ok: true, text: "ok-get" });
    expect(await fetcher.post("https://fonte/busca", { q: "corolla" })).toEqual({ ok: true, text: "ok-post" });

    expect(calls.map(({ url, method, body }) => [url, method, body])).toEqual([
      ["https://fonte/busca", "POST", "q=civic"],
      ["https://fonte/resultado", "GET", null],
      ["https://fonte/busca", "POST", "q=corolla"],
      ["https://fonte/destino-post", "POST", "q=corolla"],
    ]);
  });
});
