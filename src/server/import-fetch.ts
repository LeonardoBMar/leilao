import "server-only";

import { err, ok, type Result } from "@/lib/result";

import { headerString, pinnedRequest } from "./pinned-http";
import { isPrivateIp, resolvePublicUrl } from "./url-guard";

/**
 * Busca HTTP segura contra SSRF para o Importador Universal de Lotes (D-98).
 * Usa a guarda única (`url-guard.ts`) + `pinnedRequest` (`agent: false`, IP fixado no socket TCP,
 * sem TOCTOU/DNS Rebinding), restringe portas a 80/443, valida redirecionamentos, valida Content-Type
 * HTML/texto, impõe orçamento total único de 8 s (incluindo DNS e saltos) e teto de 2 MB descomprimidos.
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

function isAllowedContentType(contentType: string): boolean {
  if (!contentType) return true;
  return (
    contentType.includes("text/html") ||
    contentType.includes("text/plain") ||
    contentType.includes("application/xhtml+xml")
  );
}

/** Baixa o HTML de uma página pública de lote com proteção contra SSRF, IP pinning, orçamento total e teto de tamanho. */
export async function fetchExternalLotHtml(
  rawUrl: string,
): Promise<Result<{ url: string; html: string }, SafeFetchError>> {
  let currentUrl = rawUrl.trim();
  const deadline = Date.now() + FETCH_TIMEOUT_MS;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const dnsRemainingMs = deadline - Date.now();
    if (dnsRemainingMs <= 0) return err("network_error");

    const resolved = await resolvePublicUrl(currentUrl, undefined, dnsRemainingMs);
    if (!resolved.ok) return resolved;

    const reqRemainingMs = deadline - Date.now();
    if (reqRemainingMs <= 0) return err("network_error");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), reqRemainingMs);
    try {
      const response = await pinnedRequest(resolved.value, {
        method: "GET",
        signal: controller.signal,
        maxBytes: MAX_BODY_BYTES,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
          "Accept-Language": "pt-BR,pt;q=0.9",
        },
        beforeBody: (status, headers) => {
          if (status < 200 || status >= 300) return "skip";
          const contentType = headerString(headers, "content-type").toLowerCase();
          return isAllowedContentType(contentType) ? "read" : "skip";
        },
      });

      if (!response.ok) return err(response.kind);

      const { status, headers, body } = response;
      if (status >= 300 && status < 400) {
        const location = headerString(headers, "location");
        if (!location || hop === MAX_REDIRECTS) return err("blocked_by_site");
        try {
          currentUrl = new URL(location, resolved.value.url).toString();
        } catch {
          return err("invalid_url");
        }
        continue;
      }

      if (status === 403 || status === 429 || status === 503) {
        return err("blocked_by_site");
      }
      if (status < 200 || status >= 300) {
        return err("network_error");
      }

      const contentType = headerString(headers, "content-type").toLowerCase();
      if (!isAllowedContentType(contentType)) {
        return err("blocked_by_site");
      }

      if (
        body.length < 12_000 &&
        /cf-browser-verification|challenge-platform|just a moment|attention required! \| cloudflare/i.test(body)
      ) {
        return err("blocked_by_site");
      }

      return ok({ url: resolved.value.url.toString(), html: body });
    } finally {
      clearTimeout(timer);
    }
  }

  return err("blocked_by_site");
}
