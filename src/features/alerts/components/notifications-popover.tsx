"use client";

import { Bell } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { Badge, Button, Popover, PopoverContent, PopoverTrigger, useActionToast } from "@/components/ui";
import { cn } from "@/lib/utils";

import { markAlertReadAction, markAllAlertsReadAction } from "../actions";
import type { RecentUnreadAlert } from "../queries";
import { CollectorWarningSection, UnreadAlertsSection } from "./notifications-sections";

const DISMISSED_WARNING_STORAGE_KEY = "leilao:dismissed-collector-warning";
const dismissedListeners = new Set<() => void>();

function subscribeDismissedWarning(listener: () => void) {
  dismissedListeners.add(listener);
  return () => {
    dismissedListeners.delete(listener);
  };
}

function getDismissedWarningSnapshot(): string | null {
  try {
    return window.sessionStorage.getItem(DISMISSED_WARNING_STORAGE_KEY);
  } catch {
    return null;
  }
}

function getDismissedWarningServerSnapshot(): string | null {
  return null;
}

function dismissWarningInSession(key: string | null) {
  if (!key) return;
  try {
    window.sessionStorage.setItem(DISMISSED_WARNING_STORAGE_KEY, key);
  } catch {
    // Ignora bloqueio de storage no modo privado.
  }
  for (const listener of dismissedListeners) listener();
}

export type CollectorNotification = {
  variant: "destructive" | "warning";
  label: string;
  impact: string;
  lastFinishedAt?: string | null;
};

type NotificationsPopoverProps = {
  collectorWarning: CollectorNotification | null;
  alerts: readonly RecentUnreadAlert[];
  unreadTotal: number;
  isAdmin?: boolean;
};

/** Central de notificações no header: exibe falhas/atrasos de coleta e novos alertas não lidos. */
export function NotificationsPopover({
  collectorWarning,
  alerts,
  unreadTotal,
  isAdmin = false,
}: NotificationsPopoverProps) {
  const [open, setOpen] = useState(false);
  const [confirmMarkAll, setConfirmMarkAll] = useState(false);
  const [pendingAlertId, setPendingAlertId] = useState<string | null>(null);
  const dismissedWarningKey = useSyncExternalStore(
    subscribeDismissedWarning,
    getDismissedWarningSnapshot,
    getDismissedWarningServerSnapshot,
  );
  const cancelConfirmRef = useRef<HTMLButtonElement>(null);
  const markAllTriggerRef = useRef<HTMLButtonElement>(null);
  const emptyStateRef = useRef<HTMLDivElement>(null);
  const { isPending: isMarkingAllRead, run: runMarkAllRead } = useActionToast();
  const { isPending: isMarkingSingleRead, run: runMarkSingleRead } = useActionToast();
  const warningKey = collectorWarning
    ? `${collectorWarning.variant}:${collectorWarning.label}:${collectorWarning.lastFinishedAt ?? ""}`
    : null;
  const activeCollectorWarning =
    collectorWarning && (isAdmin || dismissedWarningKey !== warningKey) ? collectorWarning : null;
  const totalCount = unreadTotal + (activeCollectorWarning ? 1 : 0);
  const hasNotifications = totalCount > 0;
  const isDestructive = activeCollectorWarning?.variant === "destructive";
  const isWarning = activeCollectorWarning?.variant === "warning";
  const countBadgeVariant = isDestructive ? "destructive" : isWarning ? "warning" : "outline";

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setConfirmMarkAll(false);
      }}
    >
      <NotificationBellTrigger
        totalCount={totalCount}
        unreadTotal={unreadTotal}
        warningLabel={activeCollectorWarning?.label ?? null}
        isDestructive={isDestructive}
        isWarning={isWarning}
      />

      <PopoverContent align="end" aria-label="Notificações" className="w-90 max-w-[calc(100vw-1rem)] gap-0 p-0 sm:w-96">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <p className="text-label font-semibold text-foreground">Notificações</p>
          {hasNotifications ? (
            <Badge variant={countBadgeVariant} className="tabular-nums">
              {totalCount} {totalCount === 1 ? "item" : "itens"}
            </Badge>
          ) : null}
        </div>

        {!hasNotifications ? (
          <div ref={emptyStateRef} tabIndex={-1} className="grid gap-1 px-4 py-6 text-center outline-none">
            <p className="text-body font-medium text-foreground">Tudo em dia</p>
            <p className="text-caption text-muted">Falhas de coleta e novos alertas aparecerão aqui.</p>
          </div>
        ) : (
          <div className="max-h-[min(28rem,70dvh)] divide-y divide-border overflow-y-auto overscroll-contain">
            {activeCollectorWarning ? (
              <CollectorWarningSection
                warning={activeCollectorWarning}
                isAdmin={isAdmin}
                isDestructive={isDestructive}
                onClose={() => setOpen(false)}
                onDismiss={() => {
                  dismissWarningInSession(warningKey);
                  if (unreadTotal === 0) {
                    window.requestAnimationFrame(() => emptyStateRef.current?.focus());
                  }
                }}
              />
            ) : null}

            {unreadTotal > 0 ? (
              <UnreadAlertsSection
                alerts={alerts}
                unreadTotal={unreadTotal}
                confirmMarkAll={confirmMarkAll}
                pendingAlertId={pendingAlertId}
                isMarkingAllRead={isMarkingAllRead}
                isMarkingSingleRead={isMarkingSingleRead}
                cancelConfirmRef={cancelConfirmRef}
                markAllTriggerRef={markAllTriggerRef}
                onClose={() => setOpen(false)}
                onConfirmMarkAllChange={setConfirmMarkAll}
                onMarkSingle={(alertId) => {
                  if (isMarkingSingleRead || isMarkingAllRead) return;
                  setPendingAlertId(alertId);
                  runMarkSingleRead(async () => {
                    try {
                      return await markAlertReadAction(alertId);
                    } finally {
                      setPendingAlertId(null);
                    }
                  });
                }}
                onMarkAll={() => {
                  runMarkAllRead(async () => {
                    try {
                      return await markAllAlertsReadAction(null);
                    } finally {
                      setConfirmMarkAll(false);
                      window.requestAnimationFrame(() => {
                        (markAllTriggerRef.current ?? emptyStateRef.current)?.focus();
                      });
                    }
                  });
                }}
              />
            ) : null}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function NotificationBellTrigger({
  totalCount,
  unreadTotal,
  warningLabel,
  isDestructive,
  isWarning,
}: {
  totalCount: number;
  unreadTotal: number;
  warningLabel: string | null;
  isDestructive: boolean;
  isWarning: boolean;
}) {
  const hasNotifications = totalCount > 0;
  const statusSuffix = isDestructive
    ? " — falha na coleta"
    : isWarning && warningLabel
      ? ` — ${warningLabel.toLowerCase()}`
      : "";
  const triggerLabel = hasNotifications
    ? `Notificações (${totalCount} ${totalCount === 1 ? "pendente" : "pendentes"}${statusSuffix})`
    : "Notificações";
  const badgeText = isDestructive && unreadTotal === 0 ? "!" : totalCount > 99 ? "99+" : totalCount;

  return (
    <PopoverTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={triggerLabel}
        className={cn(
          "relative size-10 text-muted hover:text-foreground sm:size-9 pointer-coarse:size-11",
          isDestructive && "text-error hover:text-error",
        )}
      >
        <Bell aria-hidden="true" strokeWidth={1.75} className="size-4" />
        {hasNotifications ? (
          <span
            aria-hidden="true"
            className={cn(
              "absolute top-0.5 right-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-caption leading-none text-surface tabular-nums ring-2 ring-surface",
              isDestructive ? "bg-error font-bold" : isWarning ? "bg-warning font-semibold" : "bg-accent font-semibold",
            )}
          >
            {badgeText}
          </span>
        ) : null}
      </Button>
    </PopoverTrigger>
  );
}
