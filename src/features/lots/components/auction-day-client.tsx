"use client";

import { Bell, BellOff, Clock, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Badge, Button, Card } from "@/components/ui";
import { detectAuctionDayNotification, formatLiveCountdown } from "@/domain/lots/auction-day";
import { type Cents, cents } from "@/domain/money";
import { formatBRL } from "@/lib/format";
import { cn } from "@/lib/utils";

import { RefreshLotBidButton } from "./refresh-lot-bid-button";

export type AuctionDayLotItem = {
  id: string;
  lotNumber: string;
  title: string;
  auctionName: string;
  endsAtIso: string;
  currentBid: Cents | null;
  maxBid: Cents | null;
  sourceUrl: string | null;
  hasListing: boolean;
};

const STORAGE_KEY = "leilao:auction-day-alerts";
const alertListeners = new Set<() => void>();

function subscribeAlertPref(listener: () => void): () => void {
  alertListeners.add(listener);
  if (typeof window === "undefined") {
    return () => alertListeners.delete(listener);
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    alertListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function emitAlertPrefChange() {
  for (const listener of alertListeners) listener();
}

function getPermissionSnapshot(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return window.Notification.permission;
}

function getPermissionServerSnapshot(): NotificationPermission | "unsupported" {
  return "unsupported";
}

function getAlertsEnabledSnapshot(): boolean {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (window.Notification.permission !== "granted") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function getAlertsEnabledServerSnapshot(): boolean {
  return false;
}

/**
 * Painel interativo do modo "Dia de Pregão" (D-100): contagem regressiva ao vivo (`tabular-nums`),
 * folga até o limite, link direto em 1 clique para o pregão, refresh sob demanda e notificações nativas
 * opt-in via `window.Notification` enquanto a aba está aberta (custo R$ 0).
 */
export function AuctionDayClient({
  lots,
  initialNowIso,
}: {
  lots: readonly AuctionDayLotItem[];
  initialNowIso: string;
}) {
  const [nowMs, setNowMs] = useState(() => new Date(initialNowIso).getTime());
  const permission = useSyncExternalStore(subscribeAlertPref, getPermissionSnapshot, getPermissionServerSnapshot);
  const alertsEnabled = useSyncExternalStore(
    subscribeAlertPref,
    getAlertsEnabledSnapshot,
    getAlertsEnabledServerSnapshot,
  );
  const notifiedKeysRef = useRef<Set<string>>(new Set());
  const previousBidsRef = useRef<Map<string, Cents | null>>(new Map());

  const hasUrgent = lots.some((lot) => {
    const diff = new Date(lot.endsAtIso).getTime() - nowMs;
    return diff > 0 && diff < 3_600_000;
  });

  useEffect(() => {
    const intervalMs = hasUrgent ? 1000 : 30_000;
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [hasUrgent]);

  useEffect(() => {
    const canNotify =
      alertsEnabled &&
      typeof window !== "undefined" &&
      "Notification" in window &&
      window.Notification.permission === "granted";

    const now = new Date(nowMs);
    for (const lot of lots) {
      const prev = previousBidsRef.current.has(lot.id) ? (previousBidsRef.current.get(lot.id) ?? null) : lot.currentBid;
      previousBidsRef.current.set(lot.id, lot.currentBid);
      if (!canNotify) continue;

      const alert = detectAuctionDayNotification(
        {
          id: lot.id,
          label: `Lote ${lot.lotNumber} · ${lot.title}`,
          endsAt: new Date(lot.endsAtIso),
          currentBid: lot.currentBid,
          maxBid: lot.maxBid,
        },
        prev,
        now,
      );
      if (alert && !notifiedKeysRef.current.has(alert.key)) {
        notifiedKeysRef.current.add(alert.key);
        try {
          new window.Notification(alert.title, { body: alert.body });
        } catch {
          // Alguns navegadores mobile (ex.: Android Chrome) exigem ServiceWorkerRegistration.showNotification
        }
      }
    }
  }, [alertsEnabled, lots, nowMs]);

  async function toggleAlerts() {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (alertsEnabled) {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
      } catch {
        // storage indisponível
      }
      emitAlertPrefChange();
      return;
    }
    let result: NotificationPermission = window.Notification.permission;
    if (result !== "granted") {
      try {
        result = await window.Notification.requestPermission();
      } catch {
        return;
      }
    }
    if (result === "granted") {
      try {
        window.localStorage.setItem(STORAGE_KEY, "1");
      } catch {
        // storage indisponível
      }
    }
    emitAlertPrefChange();
  }

  const now = new Date(nowMs);

  return (
    <Card variant="summary" className="grid gap-3.5 border-warning-border/80 bg-warning-subtle/30 p-4 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Clock aria-hidden="true" className="size-4 text-warning" />
          <h2 id="auction-day-heading" className="text-heading-3 text-foreground">
            Dia de Pregão · Encerra hoje
          </h2>
          <Badge variant="warning">{lots.length}</Badge>
        </div>
        {permission !== "unsupported" ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={toggleAlerts}
            disabled={permission === "denied"}
            title={
              permission === "denied"
                ? "Notificações bloqueadas nas configurações do navegador"
                : "Avisar no navegador quando faltar 30 min ou o lance passar do limite"
            }
          >
            {alertsEnabled ? (
              <>
                <BellOff aria-hidden="true" className="size-3.5" />
                Silenciar alertas
              </>
            ) : (
              <>
                <Bell aria-hidden="true" className="size-3.5" />
                {permission === "denied" ? "Alertas bloqueados" : "Alertas no navegador"}
              </>
            )}
          </Button>
        ) : null}
      </div>

      <ul role="list" className="grid gap-2.5">
        {lots.map((lot) => {
          const countdown = formatLiveCountdown(new Date(lot.endsAtIso), now);
          const gap = lot.maxBid !== null && lot.currentBid !== null ? lot.maxBid - lot.currentBid : null;
          return (
            <li
              key={lot.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface px-3.5 py-2.5"
            >
              <div className="grid min-w-0 gap-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={countdown.urgent ? "destructive" : "outline"} className="font-mono tabular-nums">
                    {countdown.text}
                  </Badge>
                  <Link href={`/lotes/${lot.id}`} className="truncate font-semibold text-foreground hover:underline">
                    #{lot.lotNumber} · {lot.title}
                  </Link>
                </div>
                <p className="text-caption text-muted tabular-nums">
                  {lot.auctionName} · Lance:{" "}
                  <span className="font-medium text-foreground">
                    {lot.currentBid !== null ? formatBRL(lot.currentBid) : "—"}
                  </span>{" "}
                  · Limite:{" "}
                  <span className="font-medium text-foreground">
                    {lot.maxBid !== null ? formatBRL(lot.maxBid) : "Sem limite"}
                  </span>
                  {gap !== null ? (
                    <>
                      {" "}
                      ·{" "}
                      <span className={cn("font-medium", gap < 0 ? "text-error" : "text-success")}>
                        {gap < 0 ? `Acima ${formatBRL(cents(Math.abs(gap)))}` : `Folga ${formatBRL(cents(gap))}`}
                      </span>
                    </>
                  ) : null}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {lot.hasListing ? <RefreshLotBidButton lotId={lot.id} label="Atualizar" /> : null}
                {lot.sourceUrl ? (
                  <a
                    href={lot.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-label font-medium text-surface transition-colors hover:bg-primary-hover"
                  >
                    Ir ao pregão
                    <ExternalLink aria-hidden="true" className="size-3.5" />
                  </a>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
