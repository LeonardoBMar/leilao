import type { Cents } from "@/domain/money";

/**
 * Regras puras do modo "Dia de Pregão" ("Encerra hoje", D-100):
 * filtro de encerramento no dia civil de São Paulo, contagem regressiva ao vivo
 * e disparo de notificações nativas opt-in no navegador.
 */

export const AUCTION_DAY_TIME_ZONE = "America/Sao_Paulo";
export const CLOSING_SOON_MS = 30 * 60_000;

const DATE_KEY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: AUCTION_DAY_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Chave YYYY-MM-DD no fuso oficial do app (`America/Sao_Paulo`). */
export function saoPauloDateKey(date: Date): string {
  return DATE_KEY_FORMATTER.format(date);
}

/** Verdadeiro quando o lote ainda está aberto e encerra no mesmo dia civil (BRT/BRST) de `now`. */
export function isEndingToday(endsAt: Date | null, now: Date): boolean {
  if (endsAt === null) return false;
  if (endsAt.getTime() <= now.getTime()) return false;
  return saoPauloDateKey(endsAt) === saoPauloDateKey(now);
}

export type LiveCountdown = {
  text: string;
  /** Verdadeiro nos últimos 30 minutos antes do encerramento. */
  urgent: boolean;
  ended: boolean;
};

/** Formata contagem regressiva compacta para o modo "Dia de Pregão" (`tabular-nums`). */
export function formatLiveCountdown(endsAt: Date, now: Date): LiveCountdown {
  const diffMs = endsAt.getTime() - now.getTime();
  if (diffMs <= 0) return { text: "Encerrado", urgent: false, ended: true };

  const totalSeconds = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours >= 1) {
    return { text: `${hours}h ${String(minutes).padStart(2, "0")}m`, urgent: false, ended: false };
  }
  if (minutes >= 1) {
    return {
      text: `${minutes}m ${String(seconds).padStart(2, "0")}s`,
      urgent: diffMs <= CLOSING_SOON_MS,
      ended: false,
    };
  }
  return { text: `${seconds}s`, urgent: true, ended: false };
}

export type AuctionDayNotification = {
  key: string;
  kind: "closing_soon" | "over_limit";
  title: string;
  body: string;
};

export type AuctionDayLotAlertInput = {
  id: string;
  label: string;
  endsAt: Date;
  currentBid: Cents | null;
  maxBid: Cents | null;
};

/**
 * Decide se um lote do "Dia de Pregão" deve disparar notificação nativa no navegador (opt-in):
 * - `over_limit`: lance cruzou acima do limite fixado em relação ao lance anterior observado na sessão.
 * - `closing_soon`: faltam ≤ 30 min para encerrar e o lance atual ainda está dentro do limite.
 */
export function detectAuctionDayNotification(
  lot: AuctionDayLotAlertInput,
  previousBid: Cents | null,
  now: Date,
): AuctionDayNotification | null {
  if (
    lot.maxBid !== null &&
    lot.currentBid !== null &&
    lot.currentBid > lot.maxBid &&
    (previousBid === null || previousBid <= lot.maxBid)
  ) {
    return {
      key: `${lot.id}:over_limit:${lot.currentBid}`,
      kind: "over_limit",
      title: `Acima do limite · ${lot.label}`,
      body: "O lance atual ultrapassou o seu limite fixado.",
    };
  }

  const diffMs = lot.endsAt.getTime() - now.getTime();
  if (
    diffMs > 0 &&
    diffMs <= CLOSING_SOON_MS &&
    (lot.maxBid === null || lot.currentBid === null || lot.currentBid <= lot.maxBid)
  ) {
    const minutes = Math.max(1, Math.ceil(diffMs / 60_000));
    return {
      key: `${lot.id}:closing_soon`,
      kind: "closing_soon",
      title: `Encerra em ~${minutes} min · ${lot.label}`,
      body:
        lot.maxBid !== null
          ? "Lote ainda dentro do seu limite fixado. Hora de acompanhar o pregão."
          : "Encerramento próximo. Confira o lote antes do pregão.",
    };
  }

  return null;
}
