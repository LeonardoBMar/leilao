/**
 * Regras puras do refresh sob demanda de lance ("Atualizar lance agora", D-100).
 * Cooldown por anúncio ligado evita martelar a fonte e mantém o custo em R$ 0.
 */

export const REFRESH_COOLDOWN_MS = 3 * 60_000;

export type RefreshCooldownCheck =
  { allowed: true } | { allowed: false; elapsedMinutes: number; remainingSeconds: number };

/** Verifica se o anúncio já pode ser consultado novamente na fonte. */
export function checkRefreshCooldown(lastCheckedAt: Date | null, now: Date): RefreshCooldownCheck {
  if (lastCheckedAt === null) return { allowed: true };
  const elapsedMs = Math.max(0, now.getTime() - lastCheckedAt.getTime());
  if (elapsedMs >= REFRESH_COOLDOWN_MS) return { allowed: true };
  const remainingMs = REFRESH_COOLDOWN_MS - elapsedMs;
  return {
    allowed: false,
    elapsedMinutes: Math.floor(elapsedMs / 60_000),
    remainingSeconds: Math.ceil(remainingMs / 1000),
  };
}

/** Mensagem amigável em pt-BR quando o anúncio ainda está na janela de cooldown. */
export function formatRefreshCooldownMessage(check: Extract<RefreshCooldownCheck, { allowed: false }>): string {
  const ago =
    check.elapsedMinutes <= 0
      ? "há menos de 1 min"
      : check.elapsedMinutes === 1
        ? "há 1 min"
        : `há ${check.elapsedMinutes} min`;
  const waitMin = Math.ceil(check.remainingSeconds / 60);
  const wait = waitMin <= 1 ? "1 min" : `${waitMin} min`;
  return `Atualizado ${ago}. Aguarde ${wait} para consultar a fonte novamente.`;
}
