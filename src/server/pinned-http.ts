import "server-only";

import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

import type { ResolvedPublicUrl } from "./url-guard";

/**
 * Cliente HTTP(S) com IP pinning no socket TCP (`agent: false` + `lookup` fixado),
 * eliminando TOCTOU / DNS Rebinding e reuso de conexões keep-alive do `globalAgent`.
 * Compartilhado entre o Importador Universal (`import-fetch.ts`) e o Coletor (`collector/http.ts`).
 */

export type PinnedRequestOptions = {
  method?: "GET" | "POST";
  headers: http.OutgoingHttpHeaders;
  body?: string;
  signal: AbortSignal;
  maxBytes: number;
  /** Decide, ao receber os cabeçalhos, se lê o corpo (`"read"`) ou descarta imediatamente (`"skip"`). */
  beforeBody?: (status: number, headers: http.IncomingHttpHeaders) => "read" | "skip";
};

export type PinnedRequestResult =
  | { ok: true; status: number; headers: http.IncomingHttpHeaders; body: string }
  | { ok: false; kind: "too_large" | "network_error"; status: number | null; error: unknown };

export function headerString(headers: http.IncomingHttpHeaders, name: string): string {
  const value = headers[name.toLowerCase()];
  if (Array.isArray(value)) return value.join(", ");
  return value ?? "";
}

/** Cria função `lookup` travada no IP já validado, impedindo uma segunda resolução DNS. */
function createPinnedLookup(address: string, family: 4 | 6): LookupFunction {
  return (_hostname, options, callback) => {
    if (typeof options === "object" && options !== null && "all" in options && options.all) {
      callback(null, [{ address, family }]);
      return;
    }
    callback(null, address, family);
  };
}

function createDecodedStream(res: http.IncomingMessage): Readable {
  const encoding = headerString(res.headers, "content-encoding").trim().toLowerCase();
  if (encoding === "gzip" || encoding === "x-gzip") return res.pipe(createGunzip());
  if (encoding === "deflate") return res.pipe(createInflate());
  if (encoding === "br") return res.pipe(createBrotliDecompress());
  return res;
}

/**
 * Executa requisição HTTP(S) conectando exclusivamente ao IP validado em `target`.
 * Sempre usa `agent: false`, respeita RFC 6066 em TLS SNI (sem IP literal nem trailing dot),
 * trata erros no stream bruto e no descompressor e aplica limite estrito de bytes descomprimidos.
 */
export function pinnedRequest(target: ResolvedPublicUrl, options: PinnedRequestOptions): Promise<PinnedRequestResult> {
  const { url, hostname, address, family } = target;
  const { method = "GET", headers, body, signal, maxBytes, beforeBody } = options;
  const isHttps = url.protocol === "https:";
  const port = url.port ? Number(url.port) : isHttps ? 443 : 80;
  const pinnedLookup = createPinnedLookup(address, family);
  const bodyBuffer = body !== undefined ? Buffer.from(body, "utf8") : undefined;

  return new Promise((resolve) => {
    let settled = false;
    let cleanupActive: (() => void) | null = null;
    const finish = (outcome: PinnedRequestResult) => {
      if (settled) return;
      settled = true;
      cleanupActive?.();
      cleanupActive = null;
      resolve(outcome);
    };

    if (signal.aborted) {
      finish({ ok: false, kind: "network_error", status: null, error: signal.reason ?? new Error("Aborted") });
      return;
    }

    const outgoingHeaders: http.OutgoingHttpHeaders = {
      Host: url.host,
      "Accept-Encoding": "gzip, deflate, br",
      ...headers,
      ...(bodyBuffer !== undefined ? { "Content-Length": String(bodyBuffer.byteLength) } : {}),
    };

    const commonOptions = {
      hostname,
      port,
      path: `${url.pathname}${url.search}`,
      method,
      headers: outgoingHeaders,
      agent: false as const,
      lookup: pinnedLookup,
      signal,
    };

    const req = isHttps
      ? https.request({
          ...commonOptions,
          // RFC 6066 proíbe IP literal e trailing dot em TLS SNI (`hostname` já vem sem trailing dot).
          ...(isIP(hostname) === 0 && hostname !== "" ? { servername: hostname } : {}),
        })
      : http.request(commonOptions);

    req.on("error", (error) => finish({ ok: false, kind: "network_error", status: null, error }));

    req.on("response", (res) => {
      const status = res.statusCode ?? 0;
      // Listener defensivo antes de qualquer `res.destroy()` antecipado evita evento `'error'` não tratado no processo.
      res.on("error", (error) => {
        if (!settled) finish({ ok: false, kind: "network_error", status: null, error });
      });

      if (settled || signal.aborted) {
        res.destroy();
        req.destroy();
        finish({ ok: false, kind: "network_error", status: null, error: signal.reason ?? new Error("Aborted") });
        return;
      }

      const decision = beforeBody ? beforeBody(status, res.headers) : status >= 300 && status < 400 ? "skip" : "read";
      if (decision === "skip") {
        res.destroy();
        req.destroy();
        finish({ ok: true, status, headers: res.headers, body: "" });
        return;
      }

      const contentLength = Number(headerString(res.headers, "content-length") || "0");
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        res.destroy();
        req.destroy();
        finish({ ok: false, kind: "too_large", status, error: new Error("Content-Length exceeds limit") });
        return;
      }

      const stream = createDecodedStream(res);
      const chunks: Buffer[] = [];
      let received = 0;
      let rawReceived = 0;

      const onAbort = () => failStream("network_error", signal.reason ?? new Error("Aborted"));

      cleanupActive = () => {
        signal.removeEventListener("abort", onAbort);
        if (stream !== res) stream.destroy();
        res.destroy();
        req.destroy();
      };

      const failStream = (kind: "too_large" | "network_error", error: unknown) => {
        finish({ ok: false, kind, status: kind === "too_large" ? status : null, error });
      };

      signal.addEventListener("abort", onAbort, { once: true });

      // `.pipe()` não propaga `'close'` de `res` para o descompressor, e respostas chunked comprimidas
      // com saída zero precisam ter os bytes brutos limitados diretamente em `res`.
      if (stream !== res) {
        res.on("data", (chunk: Buffer) => {
          if (settled) return;
          rawReceived += chunk.byteLength;
          if (rawReceived > maxBytes) {
            failStream("too_large", new Error("Compressed response exceeds limit"));
          }
        });
        res.on("close", () => {
          if (!settled && !res.complete) failStream("network_error", new Error("Response closed before end"));
        });
        stream.on("error", (error) => failStream("network_error", error));
      }

      // Teto de bytes descomprimidos aplicado a cada chunk emitido pelo descompressor (evita zip/brotli bomb).
      stream.on("data", (chunk: Buffer) => {
        if (settled) return;
        received += chunk.byteLength;
        if (received > maxBytes) {
          failStream("too_large", new Error("Response body exceeds limit"));
          return;
        }
        chunks.push(chunk);
      });

      stream.on("close", () => {
        if (!settled) failStream("network_error", new Error("Stream closed before end"));
      });

      stream.on("end", () => {
        signal.removeEventListener("abort", onAbort);
        cleanupActive = null;
        finish({ ok: true, status, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") });
      });
    });

    if (bodyBuffer !== undefined) req.write(bodyBuffer);
    req.end();
  });
}
