import "server-only";

import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

import { err, ok, type Result } from "@/lib/result";

import { isPrivateIp, type ResolvedPublicUrl, resolvePublicUrl } from "./url-guard";

/**
 * Busca HTTP segura contra SSRF para o Importador Universal de Lotes (D-98).
 * Usa a guarda única (`url-guard.ts`) e fixa o IP resolvido no socket TCP (elimina TOCTOU/DNS Rebinding),
 * restringe portas a 80/443, valida redirecionamentos, valida Content-Type HTML/texto, impõe timeout total
 * de 8 s (incluindo leitura/descompressão) e teto de 2 MB descomprimidos.
 */

export { isPrivateIp };

const FETCH_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 2;

const USER_AGENT = "Mozilla/5.0 (compatible; LeilaoTrackerImport/1.0; +https://github.com/LeonardoBMar/leilao)";

export type SafeFetchError = "invalid_url" | "blocked_host" | "blocked_by_site" | "too_large" | "network_error";

/** Valida protocolo, porta, credenciais, hostname literal e IPs resolvidos via DNS antes da requisição. */
export async function validateTargetUrl(rawUrl: string): Promise<Result<URL, SafeFetchError>> {
  const resolved = await resolvePublicUrl(rawUrl);
  return resolved.ok ? ok(resolved.value.url) : resolved;
}

type PinnedResponse = {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
};

/** Cria função `lookup` travada no IP já validado, impedindo uma segunda resolução DNS (DNS Rebinding). */
function createPinnedLookup(address: string, family: 4 | 6): LookupFunction {
  return (_hostname, options, callback) => {
    if (typeof options === "object" && options !== null && "all" in options && options.all) {
      callback(null, [{ address, family }]);
      return;
    }
    callback(null, address, family);
  };
}

function headerString(headers: http.IncomingHttpHeaders, name: string): string {
  const value = headers[name];
  if (Array.isArray(value)) return value.join(", ");
  return value ?? "";
}

function createDecodedStream(res: http.IncomingMessage): Readable {
  const encoding = headerString(res.headers, "content-encoding").trim().toLowerCase();
  if (encoding === "gzip" || encoding === "x-gzip") return res.pipe(createGunzip());
  if (encoding === "deflate") return res.pipe(createInflate());
  if (encoding === "br") return res.pipe(createBrotliDecompress());
  return res;
}

function requestPinned(
  target: ResolvedPublicUrl,
  signal: AbortSignal,
): Promise<Result<PinnedResponse, SafeFetchError>> {
  const { url, address, family } = target;
  const isHttps = url.protocol === "https:";
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const port = url.port ? Number(url.port) : isHttps ? 443 : 80;
  const pinnedLookup = createPinnedLookup(address, family);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome: Result<PinnedResponse, SafeFetchError>) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };

    const headers: http.OutgoingHttpHeaders = {
      Host: url.host,
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
      "Accept-Language": "pt-BR,pt;q=0.9",
      "Accept-Encoding": "gzip, deflate, br",
    };

    const req = isHttps
      ? https.request({
          hostname,
          port,
          path: `${url.pathname}${url.search}`,
          method: "GET",
          headers,
          lookup: pinnedLookup,
          // RFC 6066 proíbe IP literal em TLS SNI.
          ...(isIP(hostname) === 0 ? { servername: hostname } : {}),
          signal,
        })
      : http.request({
          hostname,
          port,
          path: `${url.pathname}${url.search}`,
          method: "GET",
          headers,
          lookup: pinnedLookup,
          signal,
        });

    req.on("error", () => finish(err("network_error")));

    req.on("response", (res) => {
      const status = res.statusCode ?? 0;

      if (status >= 300 && status < 400) {
        res.destroy();
        finish(ok({ status, headers: res.headers, body: "" }));
        return;
      }

      if (status === 403 || status === 429 || status === 503) {
        res.destroy();
        finish(err("blocked_by_site"));
        return;
      }
      if (status < 200 || status >= 300) {
        res.destroy();
        finish(err("network_error"));
        return;
      }

      const contentType = headerString(res.headers, "content-type").toLowerCase();
      if (
        contentType &&
        !contentType.includes("text/html") &&
        !contentType.includes("text/plain") &&
        !contentType.includes("application/xhtml+xml")
      ) {
        res.destroy();
        finish(err("blocked_by_site"));
        return;
      }

      const contentLength = Number(headerString(res.headers, "content-length") || "0");
      if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        res.destroy();
        finish(err("too_large"));
        return;
      }

      const stream = createDecodedStream(res);
      const chunks: Buffer[] = [];
      let received = 0;

      const failStream = (errorCode: SafeFetchError) => {
        signal.removeEventListener("abort", onAbort);
        if (stream !== res) stream.destroy();
        res.destroy();
        req.destroy();
        finish(err(errorCode));
      };

      const onAbort = () => failStream("network_error");
      signal.addEventListener("abort", onAbort, { once: true });

      // `.pipe()` não propaga `'error'` de `res` para o stream descompressor: trata ambos explicitamente.
      if (stream !== res) {
        res.on("error", () => failStream("network_error"));
      }

      stream.on("data", (chunk: Buffer) => {
        if (settled) return;
        received += chunk.byteLength;
        if (received > MAX_BODY_BYTES) {
          failStream("too_large");
          return;
        }
        chunks.push(chunk);
      });

      stream.on("error", () => failStream("network_error"));

      stream.on("end", () => {
        signal.removeEventListener("abort", onAbort);
        finish(ok({ status, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      });
    });

    req.end();
  });
}

/** Baixa o HTML de uma página pública de lote com proteção contra SSRF, IP pinning, timeout total e teto de tamanho. */
export async function fetchExternalLotHtml(
  rawUrl: string,
): Promise<Result<{ url: string; html: string }, SafeFetchError>> {
  let currentUrl = rawUrl.trim();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const resolved = await resolvePublicUrl(currentUrl);
    if (!resolved.ok) return resolved;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await requestPinned(resolved.value, controller.signal);
      if (!response.ok) return response;

      if (response.value.status >= 300 && response.value.status < 400) {
        const location = headerString(response.value.headers, "location");
        if (!location || hop === MAX_REDIRECTS) return err("blocked_by_site");
        try {
          currentUrl = new URL(location, resolved.value.url).toString();
        } catch {
          return err("invalid_url");
        }
        continue;
      }

      const html = response.value.body;
      if (
        html.length < 12_000 &&
        /cf-browser-verification|challenge-platform|just a moment|attention required! \| cloudflare/i.test(html)
      ) {
        return err("blocked_by_site");
      }

      return ok({ url: resolved.value.url.toString(), html });
    } finally {
      clearTimeout(timer);
    }
  }

  return err("blocked_by_site");
}
