import { CheckCircle2, Circle } from "lucide-react";

import { Badge } from "@/components/ui";
import { DILIGENCE_ITEMS, summarizeDiligence } from "@/domain/lots/diligence";
import { formatBRL, formatDateTime } from "@/lib/format";

import type { DossierLot } from "./dossier-header";

function noticeBadgeProps(counts: { critical: number; warning: number }): {
  variant: "destructive" | "warning" | "success";
  label: string;
} {
  if (counts.critical > 0) return { variant: "destructive", label: `${counts.critical} crítico(s)` };
  if (counts.warning > 0) return { variant: "warning", label: `${counts.warning} alerta(s)` };
  return { variant: "success", label: "Sem alertas críticos" };
}

export function DossierDiligenceSection({ lot }: { lot: DossierLot }) {
  const diligenceSummary = summarizeDiligence(lot.diligence);
  const badge = lot.noticeAudit ? noticeBadgeProps(lot.noticeAudit.result.counts) : null;

  return (
    <>
      <section className="grid gap-2.5 border-b border-border pb-4">
        <div className="dossier-heading flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-heading-3 text-foreground">Auditoria do edital</h2>
          {badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : null}
        </div>
        {lot.noticeAudit === null ? (
          <p className="text-body text-muted">Nenhuma auditoria de edital registrada.</p>
        ) : (
          <div className="grid gap-2">
            <p className="text-caption text-muted">
              Fonte: {lot.noticeAudit.sourceLabel} · Auditado em {formatDateTime(new Date(lot.noticeAudit.auditedAt))}
            </p>
            {lot.noticeAudit.result.findings.length === 0 ? (
              <p className="text-body text-muted">Nenhuma cláusula crítica ou alerta identificado no edital.</p>
            ) : (
              <ul className="grid gap-1.5 text-caption">
                {lot.noticeAudit.result.findings.map((finding, index) => (
                  <li
                    key={`${finding.id}-${index}`}
                    className="dossier-card rounded-sm border border-border px-2.5 py-1.5 text-foreground-secondary"
                  >
                    <span className="font-semibold text-foreground">{finding.title}: </span>
                    {finding.summary} — &ldquo;{finding.excerpt}&rdquo;
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="dossier-card grid gap-2.5 border-b border-border pb-4">
        <div className="dossier-heading flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-heading-3 text-foreground">Checklist de diligência pré-lance</h2>
          <span className="text-caption text-muted tabular-nums">
            {diligenceSummary.completed} de {diligenceSummary.total} concluídos
          </span>
        </div>
        <ul className="grid grid-cols-1 gap-1.5 text-caption sm:grid-cols-2">
          {DILIGENCE_ITEMS.map((item) => {
            const checked = Boolean(lot.diligence.items[item.key]);
            return (
              <li key={item.key} className="flex items-center gap-2 text-foreground-secondary">
                {checked ? (
                  <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0 text-success" />
                ) : (
                  <Circle aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
                )}
                <span className={checked ? "text-foreground" : "text-muted"}>{item.label}</span>
              </li>
            );
          })}
        </ul>
      </section>

      {lot.tracking && lot.tracking.bidSteps.length > 0 ? (
        <section className="dossier-card grid gap-2 border-b border-border pb-4">
          <h2 className="dossier-heading text-heading-3 text-foreground">Histórico de lances observados</h2>
          <div className="grid grid-cols-2 gap-2 text-caption tabular-nums sm:grid-cols-4">
            {lot.tracking.bidSteps.slice(-12).map((step, index) => (
              <div
                key={`${step.observedAt.toISOString()}-${index}`}
                className="rounded-sm border border-border px-2 py-1"
              >
                <p className="font-semibold text-foreground">{formatBRL(step.bid)}</p>
                <p className="text-muted">{formatDateTime(step.observedAt)}</p>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
