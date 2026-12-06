import { z } from "zod";

/**
 * Login desligado no desenvolvimento local (D-31), para conferir telas sem digitar senha.
 * Vale só quando TODAS as travas passam:
 * - `NODE_ENV=development` (em build de produção nunca vale);
 * - `DEV_AUTH_BYPASS=true` e `DEV_AUTH_USER_ID` (UUID do usuário de testes) no `.env.local`;
 * - servidor iniciado por `npm run dev:local`, que escuta só em 127.0.0.1 e define `DEV_AUTH_LOOPBACK=1`
 *   (`npm run dev` escuta na rede local e segue exigindo login);
 * - requisição endereçada ao próprio computador.
 * Mesmo ligado, a DAL continua filtrando por dono: o app age como esse usuário.
 */
type DevAuthEnv = {
  NODE_ENV?: string;
  DEV_AUTH_BYPASS?: string;
  DEV_AUTH_USER_ID?: string;
  DEV_AUTH_LOOPBACK?: string;
};

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "::ffff:127.0.0.1"]);
const userIdSchema = z.uuid();

export type DevAuthProxyHeaders = {
  forwardedHost?: string | null;
  forwardedFor?: string | null;
  realIp?: string | null;
  forwarded?: string | null;
};

function allLoopbackValues(header: string | null | undefined): boolean {
  if (!header || header.trim() === "") return true;
  return header
    .split(",")
    .map((part) => hostnameOf(part))
    .every((entry) => entry !== "" && LOOPBACK_HOSTNAMES.has(entry));
}

/** Id do usuário a assumir sem login, ou `null` (o normal: login exigido). */
export function devAuthUserId(env: DevAuthEnv, host: string | null, proxyHeaders?: DevAuthProxyHeaders): string | null {
  if (env.NODE_ENV !== "development" || env.DEV_AUTH_BYPASS !== "true" || env.DEV_AUTH_LOOPBACK !== "1") return null;
  if (!host || !LOOPBACK_HOSTNAMES.has(hostnameOf(host))) return null;
  if (proxyHeaders) {
    if (proxyHeaders.forwarded && proxyHeaders.forwarded.trim() !== "") return null;
    if (!allLoopbackValues(proxyHeaders.forwardedHost)) return null;
    if (!allLoopbackValues(proxyHeaders.forwardedFor)) return null;
    if (!allLoopbackValues(proxyHeaders.realIp)) return null;
  }
  const parsed = userIdSchema.safeParse(env.DEV_AUTH_USER_ID);
  return parsed.success ? parsed.data : null;
}

/** Cabeçalho Host ou IP sem a porta ("[::1]:3100" → "[::1]", "::ffff:127.0.0.1" → "::ffff:127.0.0.1"). */
function hostnameOf(host: string): string {
  const value = host.trim().toLowerCase();
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    if (end < 0) return "";
    const rest = value.slice(end + 1);
    if (rest !== "" && !/^:\d+$/.test(rest)) return "";
    return value.slice(0, end + 1);
  }
  // IPv6 literal sem colchetes (ex.: "::1" ou "::ffff:127.0.0.1" em X-Forwarded-For): preserva intacto.
  if (value.indexOf(":") !== value.lastIndexOf(":")) return value;
  const colon = value.indexOf(":");
  if (colon >= 0) return /^:\d+$/.test(value.slice(colon)) ? value.slice(0, colon) : "";
  return value;
}
