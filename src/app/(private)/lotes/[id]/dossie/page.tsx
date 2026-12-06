import { ArrowLeft, CheckCircle2, Circle } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { RelistHistoryBlock } from "@/components/listings/relist-history-block";
import { Badge, ButtonLink, Skeleton } from "@/components/ui";
import { calculateMaxBid } from "@/domain/finance/calculator";
import { DILIGENCE_ITEMS, summarizeDiligence } from "@/domain/lots/diligence";
import { getAnalysis, listLotAnalyses } from "@/features/analyses/queries";
import { PrintDossierButton } from "@/features/lots/components/print-dossier-button";
import { getLot } from "@/features/lots/queries";
import { lotIdSchema } from "@/features/lots/schemas";
import { EXPENSE_CATEGORY_LABELS, POST_AUCTION_STATUS_LABELS } from "@/features/post-auction/labels";
import { getLotPostAuctionContext } from "@/features/post-auction/queries";
import { getLotMarketReference } from "@/features/research/queries";
import { getLotResultContext } from "@/features/results/queries";
import {
  formatBps,
  formatBRL,
  formatCalendarDate,
  formatCompactBRL,
  formatDate,
  formatDateTime,
  formatKm,
  formatRatio,
} from "@/lib/format";

export const metadata: Metadata = { title: "Dossiê do lote · Leilão Tracker" };

const OUTCOME_LABELS = {
  sold: "Arrematado",
  unsold: "Sem venda",
  withdrawn: "Retirado",
  cancelled: "Cancelado",
  unknown: "Desconhecido",
} as const;

const PERSONAL_OUTCOME_LABELS = {
  observed: "Apenas observado",
  bid_not_won: "Dei lance, não levei",
  won: "Arrematei",
} as const;

export default function LotDossierPage({ params }: PageProps<"/lotes/[id]/dossie">) {
  return (
    <Suspense fallback={<DossierSkeleton />}>
      <LotDossierContent params={params} />
    </Suspense>
  );
}

async function LotDossierContent({ params }: Pick<PageProps<"/lotes/[id]/dossie">, "params">) {
  const parsed = lotIdSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const lotId = parsed.data;

  const [lot, versions, liveMarket, resultContext, postAuction] = await Promise.all([
    getLot(lotId),
    listLotAnalyses(lotId),
    getLotMarketReference(lotId),
    getLotResultContext(lotId),
    getLotPostAuctionContext(lotId),
  ]);
  if (!lot) notFound();

  const targetVersion = versions.find((v) => v.status === "fixed") ?? versions[0] ?? null;
  const analysis = targetVersion ? await getAnalysis(targetVersion.id) : null;
  // Imutabilidade (D-16/D-96): só recalcula rascunhos; análises fixadas usam exclusivamente as saídas gravadas.
  const draftOutcome = analysis?.status === "draft" ? calculateMaxBid(analysis.inputs) : null;
  const isFixed = analysis?.status === "fixed";
  const snapshotMarket = isFixed && analysis.marketSnapshot !== null ? analysis.marketSnapshot : null;
  const dossierMarket = snapshotMarket
    ? {
        scope: snapshotMarket.scope,
        salesCount: snapshotMarket.sales.length,
        band: snapshotMarket.band,
        note: `Vendas registradas na fixação em ${formatDate(snapshotMarket.computedAt)}.`,
      }
    : liveMarket
      ? {
          scope: liveMarket.scope,
          salesCount: liveMarket.sales.length,
          band: liveMarket.band,
          note: null,
        }
      : null;

  const diligenceSummary = summarizeDiligence(lot.diligence);
  const generatedAt = new Date();
  const title = `${lot.brand} ${lot.model} ${lot.modelYear}`;

  return (
    <article className="mx-auto grid max-w-4xl gap-6 pb-8 print:max-w-none print:gap-4 print:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4 print:hidden">
        <ButtonLink href={`/lotes/${lot.id}`} variant="secondary" size="sm">
          <ArrowLeft aria-hidden="true" />
          Voltar ao lote
        </ButtonLink>
        <PrintDossierButton />
      </div>

      <header className="dossier-card grid gap-2 border-b border-border-strong pb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-caption font-medium tracking-wide text-muted uppercase">
            Dossiê de Análise · Lote {lot.lotNumber}
          </p>
          <p className="text-caption text-muted tabular-nums">Gerado em {formatDateTime(generatedAt)}</p>
        </div>
        <h1 className="text-heading-1 text-foreground">{title}</h1>
        {lot.vehicleVersion ? <p className="text-body text-foreground-secondary">{lot.vehicleVersion}</p> : null}
        <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-2 text-body sm:grid-cols-4">
          <MetaItem label="Leilão">{lot.auction.name}</MetaItem>
          <MetaItem label="Data do leilão">{formatDateTime(lot.auction.startsAt)}</MetaItem>
          <MetaItem label="Ano fab./modelo">
            <span className="tabular-nums">
              {lot.manufactureYear ?? "—"} / {lot.modelYear}
            </span>
          </MetaItem>
          <MetaItem label="Quilometragem">{lot.mileageKm === null ? "—" : formatKm(lot.mileageKm)}</MetaItem>
          {lot.currentBid !== null ? <MetaItem label="Lance atual">{formatBRL(lot.currentBid)}</MetaItem> : null}
          {lot.startingBid !== null ? <MetaItem label="Lance inicial">{formatBRL(lot.startingBid)}</MetaItem> : null}
          {lot.tracking?.market ? (
            <MetaItem label="Valor FIPE / mercado">{formatBRL(lot.tracking.market.value)}</MetaItem>
          ) : null}
        </dl>
        {lot.lotUrl ? <p className="text-caption break-all text-muted">URL de referência: {lot.lotUrl}</p> : null}
      </header>

      <RelistHistoryBlock history={lot.relist} variant="detailed" headingAs="h2" className="dossier-card" />

      <section className="grid gap-3 border-b border-border pb-4">
        <div className="dossier-heading flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-heading-3 text-foreground">Análise financeira e lance máximo</h2>
          {analysis ? (
            <Badge variant={isFixed ? "default" : "warning"}>
              {isFixed ? `Fixada v${analysis.version}` : `Rascunho v${analysis.version}`}
            </Badge>
          ) : null}
        </div>
        {analysis === null ? (
          <p className="text-body text-muted">Nenhuma análise financeira registrada para este lote.</p>
        ) : (
          <div className="grid gap-3">
            <div className="dossier-card grid grid-cols-2 gap-4 rounded-md border border-border bg-surface-subtle/50 p-3 sm:grid-cols-4">
              <MetaItem label="Lance máximo">
                <span className="text-heading-3 font-semibold text-foreground tabular-nums">
                  {isFixed
                    ? analysis.outputs?.isViable && analysis.outputs.maxBid !== null
                      ? formatBRL(analysis.outputs.maxBid)
                      : "Inviável"
                    : draftOutcome?.kind === "viable"
                      ? formatBRL(draftOutcome.maxBid)
                      : draftOutcome?.kind === "not_viable"
                        ? "Inviável"
                        : "Incompleta"}
                </span>
              </MetaItem>
              <MetaItem label="Valor de venda est.">
                <span className="tabular-nums">
                  {analysis.inputs.marketValue !== null ? formatBRL(analysis.inputs.marketValue) : "—"}
                </span>
              </MetaItem>
              <MetaItem label="Total no lance máx.">
                <span className="tabular-nums">
                  {isFixed
                    ? analysis.outputs?.totalAtMaxBid !== null && analysis.outputs?.totalAtMaxBid !== undefined
                      ? formatBRL(analysis.outputs.totalAtMaxBid)
                      : "—"
                    : draftOutcome?.kind === "viable"
                      ? formatBRL(draftOutcome.totalAtMaxBid)
                      : "—"}
                </span>
              </MetaItem>
              <MetaItem label="Prazo est. revenda">
                <span className="tabular-nums">
                  {analysis.references.expectedHoldDays !== null ? `${analysis.references.expectedHoldDays} dias` : "—"}
                </span>
              </MetaItem>
            </div>
            <dl className="dossier-card grid grid-cols-2 gap-x-6 gap-y-1.5 text-caption sm:grid-cols-3">
              <CostRow label="Comissão">
                {analysis.inputs.commissionMode === "percentage"
                  ? analysis.inputs.commissionRateBps !== null
                    ? formatBps(analysis.inputs.commissionRateBps)
                    : "—"
                  : analysis.inputs.commissionFixed !== null
                    ? formatBRL(analysis.inputs.commissionFixed)
                    : "—"}
              </CostRow>
              <CostRow label="Reparos">{formatOptionalMoney(analysis.inputs.repairCost)}</CostRow>
              <CostRow label="Documentação">{formatOptionalMoney(analysis.inputs.documentationCost)}</CostRow>
              <CostRow label="Transporte">{formatOptionalMoney(analysis.inputs.transportCost)}</CostRow>
              <CostRow label="Pneus">{formatOptionalMoney(analysis.inputs.tiresCost)}</CostRow>
              <CostRow label="Revisão">{formatOptionalMoney(analysis.inputs.serviceCost)}</CostRow>
              <CostRow label="Outras taxas">{formatOptionalMoney(analysis.inputs.otherFees)}</CostRow>
              <CostRow label="Débitos / IPVA">{formatOptionalMoney(analysis.inputs.debtsCost)}</CostRow>
              <CostRow label="Custos de venda">{formatOptionalMoney(analysis.inputs.sellingCost)}</CostRow>
              <CostRow label="Impostos">{formatOptionalMoney(analysis.inputs.taxCost)}</CostRow>
              <CostRow label="Reserva de risco">
                {analysis.inputs.riskReserve !== null
                  ? formatBRL(analysis.inputs.riskReserve)
                  : analysis.inputs.riskReserveRateBps !== null
                    ? formatBps(analysis.inputs.riskReserveRateBps)
                    : "—"}
              </CostRow>
              <CostRow label="Margem desejada">
                {analysis.inputs.desiredMargin !== null
                  ? formatBRL(analysis.inputs.desiredMargin)
                  : analysis.inputs.desiredMarginRateBps !== null
                    ? formatBps(analysis.inputs.desiredMarginRateBps)
                    : "—"}
              </CostRow>
            </dl>
            {analysis.references.notes ? (
              <p className="text-caption whitespace-pre-wrap text-foreground-secondary">
                <span className="font-medium text-foreground">Observações: </span>
                {analysis.references.notes}
              </p>
            ) : null}
          </div>
        )}
      </section>

      <section className="dossier-card grid gap-2 border-b border-border pb-4">
        <h2 className="dossier-heading text-heading-3 text-foreground">Concorrência de mercado</h2>
        {dossierMarket === null || dossierMarket.salesCount === 0 ? (
          <p className="text-body text-muted">Sem vendas comparáveis suficientes no catálogo para este veículo.</p>
        ) : (
          <div className="grid gap-1 text-body text-foreground-secondary tabular-nums">
            <p>
              {dossierMarket.band
                ? `Faixa típica de arremate: ${formatCompactBRL(dossierMarket.band.low)} a ${formatCompactBRL(dossierMarket.band.high)} (mediana ${formatCompactBRL(dossierMarket.band.median)}, ${dossierMarket.salesCount} vendas).`
                : `${dossierMarket.salesCount} vendas parecidas registradas (amostra abaixo do mínimo de 5 para faixa).`}
            </p>
            <p className="text-caption text-muted">
              Recorte: {dossierMarket.scope}.{dossierMarket.note ? ` ${dossierMarket.note}` : ""}
            </p>
          </div>
        )}
      </section>

      <section className="grid gap-2.5 border-b border-border pb-4">
        <div className="dossier-heading flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-heading-3 text-foreground">Auditoria do edital</h2>
          {lot.noticeAudit ? (
            <Badge
              variant={
                lot.noticeAudit.result.counts.critical > 0
                  ? "destructive"
                  : lot.noticeAudit.result.counts.warning > 0
                    ? "warning"
                    : "success"
              }
            >
              {lot.noticeAudit.result.counts.critical > 0
                ? `${lot.noticeAudit.result.counts.critical} crítico(s)`
                : lot.noticeAudit.result.counts.warning > 0
                  ? `${lot.noticeAudit.result.counts.warning} alerta(s)`
                  : "Sem alertas críticos"}
            </Badge>
          ) : null}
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

      {resultContext?.current || postAuction ? (
        <section className="grid gap-3 border-b border-border pb-4">
          <h2 className="dossier-heading text-heading-3 text-foreground">Resultado e pós-arremate</h2>
          {resultContext?.current ? (
            <dl className="dossier-card grid grid-cols-2 gap-x-6 gap-y-2 text-body sm:grid-cols-4">
              <MetaItem label="Desfecho do lote">{OUTCOME_LABELS[resultContext.current.outcome]}</MetaItem>
              <MetaItem label="Participação">{PERSONAL_OUTCOME_LABELS[resultContext.current.personalOutcome]}</MetaItem>
              <MetaItem label="Lance final">
                <span className="tabular-nums">
                  {resultContext.current.finalBid !== null ? formatBRL(resultContext.current.finalBid) : "—"}
                </span>
              </MetaItem>
              <MetaItem label="Data do registro">{formatDate(resultContext.current.recordedAt)}</MetaItem>
            </dl>
          ) : null}
          {postAuction ? (
            <div className="grid gap-2.5">
              <dl className="dossier-card grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border border-border bg-surface-subtle/50 p-3 text-body sm:grid-cols-4">
                <MetaItem label="Etapa">{POST_AUCTION_STATUS_LABELS[postAuction.record.status]}</MetaItem>
                <MetaItem label="Total investido">
                  <span className="font-semibold tabular-nums">{formatBRL(postAuction.pnl.totalInvested)}</span>
                </MetaItem>
                <MetaItem label="Lucro realizado">
                  <span className="font-semibold tabular-nums">
                    {postAuction.pnl.realizedProfit !== null ? formatBRL(postAuction.pnl.realizedProfit) : "Em aberto"}
                  </span>
                </MetaItem>
                <MetaItem label="ROI realizado">
                  <span className="font-semibold tabular-nums">
                    {postAuction.pnl.realizedRoiRatio !== null ? formatRatio(postAuction.pnl.realizedRoiRatio) : "—"}
                  </span>
                </MetaItem>
              </dl>
              {postAuction.expenses.length > 0 ? (
                <table className="w-full border-collapse text-caption">
                  <thead>
                    <tr className="border-b border-border text-left text-muted">
                      <th className="py-1 pr-3 font-medium">Data</th>
                      <th className="py-1 pr-3 font-medium">Categoria</th>
                      <th className="py-1 pr-3 font-medium">Descrição</th>
                      <th className="py-1 text-right font-medium">Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {postAuction.expenses.map((expense) => (
                      <tr key={expense.id} className="dossier-card border-b border-border/60">
                        <td className="py-1 pr-3 tabular-nums">{formatCalendarDate(expense.incurredAt)}</td>
                        <td className="py-1 pr-3">{EXPENSE_CATEGORY_LABELS[expense.category]}</td>
                        <td className="py-1 pr-3">{expense.description}</td>
                        <td className="py-1 text-right tabular-nums">{formatBRL(expense.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <footer className="flex items-center justify-between text-caption text-muted">
        <span>Leilão Tracker — Dossiê de análise individual</span>
        <span className="tabular-nums">Lote {lot.lotNumber}</span>
      </footer>
    </article>
  );
}

function MetaItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="text-body text-foreground">{children}</dd>
    </div>
  );
}

function CostRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-border/60 py-1">
      <dt className="text-muted">{label}</dt>
      <dd className="font-medium text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

function formatOptionalMoney(value: Parameters<typeof formatBRL>[0] | null): string {
  return value === null ? "—" : formatBRL(value);
}

function DossierSkeleton() {
  return (
    <div className="mx-auto grid max-w-4xl gap-6">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-44 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}
