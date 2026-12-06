import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { err, ok, type Result } from "@/lib/result";

/**
 * Guarda única anti-SSRF para buscas HTTP externas (Importador Universal e Coletor).
 * Faz parse canônico de IPv4 e IPv6 (128 bits), restringe protocolo/porta/credenciais
 * e resolve DNS devolvendo o endereço validado para fixação no socket (evita DNS Rebinding).
 */

export type UrlGuardError = "invalid_url" | "blocked_host" | "network_error";

export type ResolvedAddress = {
  address: string;
  family: 4 | 6;
};

export type ResolvedPublicUrl = {
  url: URL;
  /** Hostname normalizado sem colchetes IPv6 e sem ponto final (seguro para TLS SNI RFC 6066). */
  hostname: string;
  address: string;
  family: 4 | 6;
};

export type DnsLookupFn = (host: string) => Promise<readonly ResolvedAddress[]>;

const ALLOWED_PORTS = new Set(["", "80", "443"]);

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
}

function isPrivateIpv4Octets(a: number, b: number, c: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast / reserved
  return false;
}

/** Converte qualquer representação válida de IPv6 em 8 hextetos de 16 bits. */
function parseIpv6Hextets(rawIp: string): number[] | null {
  // Remove eventual zone index (%eth0)
  const zoneIndex = rawIp.indexOf("%");
  const ip = (zoneIndex >= 0 ? rawIp.slice(0, zoneIndex) : rawIp).toLowerCase();

  let working = ip;
  // Converte sufixo IPv4 embutido (ex.: ::ffff:127.0.0.1) em 2 hextetos hex
  const lastColon = working.lastIndexOf(":");
  if (lastColon >= 0 && working.slice(lastColon + 1).includes(".")) {
    const octets = parseIpv4Octets(working.slice(lastColon + 1));
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = working.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const groups = side.split(":");
    const out: number[] = [];
    for (const group of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
      out.push(Number.parseInt(group, 16));
    }
    return out;
  };

  const left = parseSide(doubleColonParts[0] ?? "");
  if (!left) return null;

  if (doubleColonParts.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSide(doubleColonParts[1] ?? "");
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function isEmbeddedIpv4Private(hi: number, lo: number): boolean {
  return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff);
}

function isPrivateIpv6Hextets(h: readonly number[]): boolean {
  const h0 = h[0] ?? 0;
  const h1 = h[1] ?? 0;
  const h2 = h[2] ?? 0;
  const h3 = h[3] ?? 0;
  const h4 = h[4] ?? 0;
  const h5 = h[5] ?? 0;
  const h6 = h[6] ?? 0;
  const h7 = h[7] ?? 0;

  const firstFiveZero = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0;

  // :: (unspecified), ::1 (loopback) e IPv4-compatible deprecated (::/96)
  if (firstFiveZero && h5 === 0) return true;

  // IPv4-mapped ::ffff:0:0/96 (tanto decimal quanto hex ou expandido)
  if (firstFiveZero && h5 === 0xffff) {
    return isEmbeddedIpv4Private(h6, h7);
  }

  // IPv4-translated ::ffff:0:0:0/96
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
    return isEmbeddedIpv4Private(h6, h7);
  }

  // NAT64 well-known (64:ff9b::/96) e local-use (64:ff9b:1::/48)
  if (h0 === 0x0064 && h1 === 0xff9b && ((h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) || h2 === 0x0001)) {
    return true;
  }

  // Discard-Only 100::/64
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;

  // Teredo 2001:0000::/32, Benchmarking 2001:2::/48 e Documentation 2001:db8::/32
  if (h0 === 0x2001 && (h1 === 0x0000 || (h1 === 0x0002 && h2 === 0x0000) || h1 === 0x0db8)) return true;

  // 6to4 2002::/16 — extrai IPv4 embutido em h1:h2
  if (h0 === 0x2002) {
    return isEmbeddedIpv4Private(h1, h2);
  }

  // ULA fc00::/7
  if ((h0 & 0xfe00) === 0xfc00) return true;

  // Link-local fe80::/10 e site-local deprecated fec0::/10
  if ((h0 & 0xffc0) === 0xfe80 || (h0 & 0xffc0) === 0xfec0) return true;

  // Multicast ff00::/8
  if ((h0 & 0xff00) === 0xff00) return true;

  return false;
}

/** Verifica se um endereço IPv4 ou IPv6 pertence a faixa privada, loopback, link-local ou reservada. */
export function isPrivateIp(ip: string): boolean {
  const normalized = ip
    .replace(/^\[|\]$/g, "")
    .trim()
    .toLowerCase();
  const version = isIP(normalized);
  if (version === 4) {
    const octets = parseIpv4Octets(normalized);
    return octets === null ? true : isPrivateIpv4Octets(octets[0], octets[1], octets[2]);
  }
  if (version === 6) {
    const hextets = parseIpv6Hextets(normalized);
    return hextets === null ? true : isPrivateIpv6Hextets(hextets);
  }
  return true;
}

/** Valida sintaxe, esquema HTTP(S), porta padrão (80/443), ausência de credenciais e host/IP literal. */
export function validatePublicUrlSyntax(rawUrl: string): Result<URL, "invalid_url" | "blocked_host"> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return err("invalid_url");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return err("invalid_url");
  if (url.username || url.password) return err("blocked_host");
  if (!ALLOWED_PORTS.has(url.port)) return err("blocked_host");

  const host = url.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "")
    .toLowerCase();
  if (
    host === "" ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return err("blocked_host");
  }

  if (isIP(host) !== 0) {
    return isPrivateIp(host) ? err("blocked_host") : ok(url);
  }

  return ok(url);
}

async function defaultLookup(host: string): Promise<readonly ResolvedAddress[]> {
  const entries = await lookup(host, { all: true });
  return entries.map((entry) => ({ address: entry.address, family: entry.family === 6 ? 6 : 4 }));
}

async function lookupWithTimeout(
  host: string,
  lookupImpl: DnsLookupFn,
  timeoutMs?: number,
): Promise<readonly ResolvedAddress[]> {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) {
    return lookupImpl(host);
  }
  const boundedMs = Math.max(1, timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      lookupImpl(host),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("DNS timeout")), boundedMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Valida sintaxe da URL, resolve DNS e garante que todos os IPs retornados são públicos. */
export async function resolvePublicUrl(
  rawUrl: string,
  lookupImpl: DnsLookupFn = defaultLookup,
  timeoutMs?: number,
): Promise<Result<ResolvedPublicUrl, UrlGuardError>> {
  const parsed = validatePublicUrlSyntax(rawUrl);
  if (!parsed.ok) return parsed;

  const url = parsed.value;
  const host = url.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "")
    .toLowerCase();
  const ipVersion = isIP(host);
  if (ipVersion === 4 || ipVersion === 6) {
    return ok({ url, hostname: host, address: host, family: ipVersion });
  }

  let addresses: readonly ResolvedAddress[];
  try {
    addresses = await lookupWithTimeout(host, lookupImpl, timeoutMs);
  } catch {
    return err("network_error");
  }

  if (addresses.length === 0) return err("network_error");
  if (addresses.some((entry) => isPrivateIp(entry.address))) return err("blocked_host");

  // Prefere IPv4 quando disponível para maior compatibilidade com servidores brasileiros de leilão.
  const chosen = addresses.find((entry) => entry.family === 4) ?? addresses[0];
  if (!chosen) return err("network_error");

  return ok({ url, hostname: host, address: chosen.address, family: chosen.family });
}
