import { describe, expect, it } from "vitest";

import { checkRefreshCooldown, formatRefreshCooldownMessage, REFRESH_COOLDOWN_MS } from "./refresh";

const NOW = new Date("2026-11-28T15:00:00Z");

describe("checkRefreshCooldown", () => {
  it("libera quando nunca foi verificado ou passou de 3 minutos", () => {
    expect(checkRefreshCooldown(null, NOW)).toEqual({ allowed: true });
    expect(checkRefreshCooldown(new Date(NOW.getTime() - REFRESH_COOLDOWN_MS), NOW)).toEqual({ allowed: true });
    expect(checkRefreshCooldown(new Date(NOW.getTime() - REFRESH_COOLDOWN_MS - 10_000), NOW)).toEqual({
      allowed: true,
    });
  });

  it("bloqueia dentro da janela de 3 minutos com tempo decorrido e restante", () => {
    const recent = checkRefreshCooldown(new Date(NOW.getTime() - 30_000), NOW);
    expect(recent).toEqual({ allowed: false, elapsedMinutes: 0, remainingSeconds: 150 });
    if (!recent.allowed) {
      expect(formatRefreshCooldownMessage(recent)).toBe(
        "Atualizado há menos de 1 min. Aguarde 3 min para consultar a fonte novamente.",
      );
    }

    const oneMin = checkRefreshCooldown(new Date(NOW.getTime() - 75_000), NOW);
    expect(oneMin).toEqual({ allowed: false, elapsedMinutes: 1, remainingSeconds: 105 });
    if (!oneMin.allowed) {
      expect(formatRefreshCooldownMessage(oneMin)).toBe(
        "Atualizado há 1 min. Aguarde 2 min para consultar a fonte novamente.",
      );
    }

    const twoMin = checkRefreshCooldown(new Date(NOW.getTime() - 140_000), NOW);
    expect(twoMin).toEqual({ allowed: false, elapsedMinutes: 2, remainingSeconds: 40 });
    if (!twoMin.allowed) {
      expect(formatRefreshCooldownMessage(twoMin)).toBe(
        "Atualizado há 2 min. Aguarde 1 min para consultar a fonte novamente.",
      );
    }
  });
});
