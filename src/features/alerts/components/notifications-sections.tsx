"use client";

import { AlertTriangle, BellRing, Check, CheckCheck, ChevronRight, LoaderCircle } from "lucide-react";
import Link from "next/link";
import type { RefObject } from "react";

import { Button } from "@/components/ui";
import { formatCompactDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import type { RecentUnreadAlert } from "../queries";
import type { CollectorNotification } from "./notifications-popover";

function CollectorWarningBody({ warning, isDestructive }: { warning: CollectorNotification; isDestructive: boolean }) {
  return (
    <>
      <AlertTriangle
        aria-hidden="true"
        className={cn("mt-0.5 size-4 shrink-0", isDestructive ? "text-error" : "text-warning")}
      />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-label font-semibold text-foreground">{warning.label}</span>
        <span className="text-caption text-foreground-secondary">{warning.impact}</span>
        <span className="text-caption text-muted tabular-nums">
          {warning.lastFinishedAt
            ? `Última coleta concluída: ${formatCompactDateTime(new Date(warning.lastFinishedAt))}.`
            : "Os dados voltam a atualizar assim que a coleta normalizar."}
        </span>
      </div>
    </>
  );
}

export function CollectorWarningSection({
  warning,
  isAdmin,
  isDestructive,
  onClose,
  onDismiss,
}: {
  warning: CollectorNotification;
  isAdmin: boolean;
  isDestructive: boolean;
  onClose: () => void;
  onDismiss: () => void;
}) {
  const toneClass = isDestructive ? "border-error-border bg-error-subtle" : "border-warning-border bg-warning-subtle";

  return (
    <div className="grid gap-2 px-4 py-3">
      <p className="font-mono text-overline text-muted uppercase">Coleta</p>
      {isAdmin ? (
        <Link
          href="/sistema"
          onClick={onClose}
          className={cn(
            "group flex items-start gap-2.5 rounded-md border p-2.5 transition-[box-shadow,border-color] outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-2 focus-visible:outline-transparent",
            toneClass,
            isDestructive
              ? "hover:ring-1 hover:ring-error-border hover:ring-inset"
              : "hover:ring-1 hover:ring-warning-border hover:ring-inset",
          )}
        >
          <CollectorWarningBody warning={warning} isDestructive={isDestructive} />
          <ChevronRight
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
          />
        </Link>
      ) : (
        <div className={cn("grid gap-2 rounded-md border p-2.5", toneClass)}>
          <div className="flex items-start gap-2.5">
            <CollectorWarningBody warning={warning} isDestructive={isDestructive} />
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onDismiss} className="w-fit justify-self-end">
            Dispensar aviso
          </Button>
        </div>
      )}
    </div>
  );
}

export function UnreadAlertsSection({
  alerts,
  unreadTotal,
  confirmMarkAll,
  pendingAlertId,
  isMarkingAllRead,
  isMarkingSingleRead,
  cancelConfirmRef,
  markAllTriggerRef,
  onClose,
  onConfirmMarkAllChange,
  onMarkSingle,
  onMarkAll,
}: {
  alerts: readonly RecentUnreadAlert[];
  unreadTotal: number;
  confirmMarkAll: boolean;
  pendingAlertId: string | null;
  isMarkingAllRead: boolean;
  isMarkingSingleRead: boolean;
  cancelConfirmRef: RefObject<HTMLButtonElement | null>;
  markAllTriggerRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onConfirmMarkAllChange: (open: boolean) => void;
  onMarkSingle: (alertId: string) => void;
  onMarkAll: () => void;
}) {
  return (
    <div className="grid gap-2 px-4 py-3">
      <div className="flex items-center justify-between">
        <p className="font-mono text-overline text-muted uppercase">Novos alertas</p>
        <span className="text-caption text-muted tabular-nums">
          {unreadTotal} {unreadTotal === 1 ? "não lido" : "não lidos"}
        </span>
      </div>

      <ul role="list" className="grid gap-0.5">
        {alerts.map((alert) => {
          const href = alert.trackedLotId ? (`/lotes/${alert.trackedLotId}` as const) : ("/alertas" as const);
          const isThisPending = isMarkingSingleRead && pendingAlertId === alert.id;
          return (
            <li key={alert.id} className="flex items-center gap-2">
              <Link
                href={href}
                onClick={onClose}
                className="group flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-2 text-body transition-colors outline-none hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-2 focus-visible:outline-transparent pointer-coarse:min-h-11"
              >
                <BellRing aria-hidden="true" className="size-3.5 shrink-0 text-accent" />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="line-clamp-1 text-label text-foreground" title={alert.title}>
                    {alert.title}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted tabular-nums">
                    {alert.watchName ? (
                      <>
                        <span className="truncate">{alert.watchName}</span>
                        <span aria-hidden="true" className="shrink-0 text-border-strong">
                          ·
                        </span>
                      </>
                    ) : null}
                    <time dateTime={alert.createdAt.toISOString()} className="shrink-0">
                      {formatCompactDateTime(alert.createdAt)}
                    </time>
                  </span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
                />
              </Link>
              <button
                type="button"
                disabled={(isMarkingSingleRead && pendingAlertId !== alert.id) || isMarkingAllRead}
                aria-busy={isThisPending ? true : undefined}
                aria-label={`Marcar alerta “${alert.title}” como lido`}
                title="Marcar como lido"
                onClick={() => onMarkSingle(alert.id)}
                className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted transition-colors outline-none hover:bg-surface-subtle hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent disabled:pointer-events-none disabled:opacity-50 pointer-coarse:size-11"
              >
                {isThisPending ? (
                  <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Check aria-hidden="true" className="size-3.5" />
                )}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/alertas"
          onClick={onClose}
          className="-mx-2 inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-label font-medium text-accent outline-none hover:text-accent-hover hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-2 focus-visible:outline-transparent pointer-coarse:min-h-11"
        >
          Ver todos os alertas
          <ChevronRight aria-hidden="true" className="size-3.5" />
        </Link>
        {confirmMarkAll ? (
          <div className="flex items-center gap-1.5">
            <Button
              ref={cancelConfirmRef}
              type="button"
              variant="ghost"
              size="sm"
              disabled={isMarkingAllRead}
              onClick={() => {
                onConfirmMarkAllChange(false);
                window.requestAnimationFrame(() => markAllTriggerRef.current?.focus());
              }}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={isMarkingAllRead}
              loadingLabel="Marcando…"
              onClick={onMarkAll}
            >
              Confirmar ({unreadTotal})
            </Button>
          </div>
        ) : (
          <Button
            ref={markAllTriggerRef}
            type="button"
            variant="ghost"
            size="sm"
            loading={isMarkingAllRead}
            loadingLabel="Marcando…"
            onClick={() => {
              if (unreadTotal > 1) {
                onConfirmMarkAllChange(true);
                window.requestAnimationFrame(() => cancelConfirmRef.current?.focus());
                return;
              }
              onMarkAll();
            }}
          >
            <CheckCheck aria-hidden="true" />
            Marcar lidos
          </Button>
        )}
      </div>
    </div>
  );
}
