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

function ipv4Cidr(a: number, b: number, c: number, d: number, prefixLen: number): readonly [number, number] {
  const mask = (0xffff_ffff << (32 - prefixLen)) >>> 0;
  const base = ((((a << 24) | (b << 16) | (c << 8) | d) >>> 0) & mask) >>> 0;
  return [base, mask];
}

const PRIVATE_IPV4_CIDRS: readonly (readonly [number, number])[] = [
  ipv4Cidr(0, 0, 0, 0, 8), // current network / unspecified
  ipv4Cidr(10, 0, 0, 0, 8), // RFC 1918
  ipv4Cidr(100, 64, 0, 0, 10), // CGNAT 100.64.0.0/10
  ipv4Cidr(127, 0, 0, 0, 8), // loopback
  ipv4Cidr(169, 254, 0, 0, 16), // link-local / cloud metadata
  ipv4Cidr(172, 16, 0, 0, 12), // RFC 1918
  ipv4Cidr(192, 0, 0, 0, 24), // IETF protocol assignments
  ipv4Cidr(192, 0, 2, 0, 24), // TEST-NET-1
  ipv4Cidr(192, 168, 0, 0, 16), // RFC 1918
  ipv4Cidr(198, 18, 0, 0, 15), // benchmarking
  ipv4Cidr(198, 51, 100, 0, 24), // TEST-NET-2
  ipv4Cidr(203, 0, 113, 0, 24), // TEST-NET-3
  ipv4Cidr(224, 0, 0, 0, 3), // multicast / reserved (224.0.0.0–255.255.255.255)
];

function isPrivateIpv4Uint32(ip: number): boolean {
  const unsigned = ip >>> 0;
  return PRIVATE_IPV4_CIDRS.some(([base, mask]) => (unsigned & mask) >>> 0 === base);
}

function parseIpv4Uint32(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  const [a = 0, b = 0, c = 0, d = 0] = nums;
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

const IPV6_ALL_MASK = (1n << 128n) - 1n;

function hextetsToBigInt(hextets: readonly number[]): bigint {
  let out = 0n;
  for (const part of hextets) out = (out << 16n) | BigInt(part);
  return out;
}

function ipv6Cidr(h0: number, h1: number, h2: number, prefixLen: number): readonly [bigint, bigint] {
  const mask = (IPV6_ALL_MASK << BigInt(128 - prefixLen)) & IPV6_ALL_MASK;
  const raw = (BigInt(h0) << 112n) | (BigInt(h1) << 96n) | (BigInt(h2) << 80n);
  return [raw & mask, mask];
}

const PRIVATE_IPV6_CIDRS: readonly (readonly [bigint, bigint])[] = [
  ipv6Cidr(0x0000, 0x0000, 0x0000, 96), // ::, ::1, deprecated ::/96
  ipv6Cidr(0x0064, 0xff9b, 0x0000, 96), // NAT64 well-known
  ipv6Cidr(0x0064, 0xff9b, 0x0001, 48), // NAT64 local-use
  ipv6Cidr(0x0100, 0x0000, 0x0000, 64), // Discard-Only
  ipv6Cidr(0x2001, 0x0000, 0x0000, 32), // Teredo
  ipv6Cidr(0x2001, 0x0002, 0x0000, 48), // Benchmarking
  ipv6Cidr(0x2001, 0x0db8, 0x0000, 32), // Documentation
  ipv6Cidr(0xfc00, 0x0000, 0x0000, 7), // ULA fc00::/7
  ipv6Cidr(0xfe80, 0x0000, 0x0000, 10), // Link-local fe80::/10
  ipv6Cidr(0xfec0, 0x0000, 0x0000, 10), // Site-local fec0::/10
  ipv6Cidr(0xff00, 0x0000, 0x0000, 8), // Multicast ff00::/8
];

const EMBEDDED_IPV4_PREFIXES: readonly { base: bigint; mask: bigint; shift: bigint }[] = [
  // ::ffff:0:0/96 (IPv4-mapped)
  {
    base: 0x0000_0000_0000_0000_0000_ffff_0000_0000n,
    mask: 0xffff_ffff_ffff_ffff_ffff_ffff_0000_0000n,
    shift: 0n,
  },
  // ::ffff:0:0:0/96 (IPv4-translated)
  {
    base: 0x0000_0000_0000_0000_ffff_0000_0000_0000n,
    mask: 0xffff_ffff_ffff_ffff_ffff_ffff_0000_0000n,
    shift: 0n,
  },
  // 2002::/16 (6to4 com IPv4 embutido nos hextetos 1 e 2)
  {
    base: 0x2002_0000_0000_0000_0000_0000_0000_0000n,
    mask: 0xffff_0000_0000_0000_0000_0000_0000_0000n,
    shift: 80n,
  },
];

/** Converte qualquer representação válida de IPv6 em 8 hextetos de 16 bits. */
function parseIpv6Hextets(rawIp: string): number[] | null {
  // Remove eventual zone index (%eth0)
  const zoneIndex = rawIp.indexOf("%");
  const ip = (zoneIndex >= 0 ? rawIp.slice(0, zoneIndex) : rawIp).toLowerCase();

  let working = ip;
  // Converte sufixo IPv4 embutido (ex.: ::ffff:127.0.0.1) em 2 hextetos hex
  const lastColon = working.lastIndexOf(":");
  if (lastColon >= 0 && working.slice(lastColon + 1).includes(".")) {
    const embedded = parseIpv4Uint32(working.slice(lastColon + 1));
    if (embedded === null) return null;
    const hi = ((embedded >>> 16) & 0xffff).toString(16);
    const lo = (embedded & 0xffff).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = working.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const out: number[] = [];
    for (const group of side.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
      out.push(Number.parseInt(group, 16));
    }
    return out;
  };

  const left = parseSide(doubleColonParts[0] ?? "");
  if (!left) return null;
  if (doubleColonParts.length === 1) return left.length === 8 ? left : null;

  const right = parseSide(doubleColonParts[1] ?? "");
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  return missing < 1 ? null : [...left, ...Array<number>(missing).fill(0), ...right];
}

function isPrivateIpv6Hextets(hextets: readonly number[]): boolean {
  const addr = hextetsToBigInt(hextets);
  if (PRIVATE_IPV6_CIDRS.some(([base, mask]) => (addr & mask) === base)) return true;

  for (const rule of EMBEDDED_IPV4_PREFIXES) {
    if ((addr & rule.mask) === rule.base) {
      return isPrivateIpv4Uint32(Number((addr >> rule.shift) & 0xffff_ffffn));
    }
  }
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
    const parsed = parseIpv4Uint32(normalized);
    return parsed === null ? true : isPrivateIpv4Uint32(parsed);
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
