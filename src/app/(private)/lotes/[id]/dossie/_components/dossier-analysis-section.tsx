import { Badge } from "@/components/ui";
import { calculateMaxBid } from "@/domain/finance/calculator";
import type { getAnalysis } from "@/features/analyses/queries";
import type { getLotMarketReference } from "@/features/research/queries";
import { formatBps, formatBRL, formatCompactBRL } from "@/lib/format";

import { CostRow, formatOptionalMoney, MetaItem } from "./dossier-header";

export type DossierAnalysis = NonNullable<Awaited<ReturnType<typeof getAnalysis>>>;
export type DossierMarket = {
  scope: string;
  salesCount: number;
  band: NonNullable<Awaited<ReturnType<typeof getLotMarketReference>>>["band"];
  note: string | null;
};

type DraftOutcome = ReturnType<typeof calculateMaxBid>;

function resolveMaxBidLabel(analysis: DossierAnalysis, draftOutcome: DraftOutcome | null): string {
  if (analysis.status === "fixed") {
    return analysis.outputs?.isViable && analysis.outputs.maxBid !== null
      ? formatBRL(analysis.outputs.maxBid)
      : "Inviável";
  }
  if (draftOutcome?.kind === "viable") return formatBRL(draftOutcome.maxBid);
  return draftOutcome?.kind === "not_viable" ? "Inviável" : "Incompleta";
}

function resolveTotalAtMaxBidLabel(analysis: DossierAnalysis, draftOutcome: DraftOutcome | null): string {
  if (analysis.status === "fixed") {
    const total = analysis.outputs?.totalAtMaxBid;
    return total !== null && total !== undefined ? formatBRL(total) : "—";
  }
  return draftOutcome?.kind === "viable" ? formatBRL(draftOutcome.totalAtMaxBid) : "—";
}

function formatCommission(inputs: DossierAnalysis["inputs"]): string {
  if (inputs.commissionMode === "percentage") {
    return inputs.commissionRateBps !== null ? formatBps(inputs.commissionRateBps) : "—";
  }
  return inputs.commissionFixed !== null ? formatBRL(inputs.commissionFixed) : "—";
}

function formatMoneyOrRate(
  money: Parameters<typeof formatBRL>[0] | null,
  rate: Parameters<typeof formatBps>[0] | null,
) {
  if (money !== null) return formatBRL(money);
  return rate !== null ? formatBps(rate) : "—";
}

export function DossierAnalysisSection({
  analysis,
  market,
}: {
  analysis: DossierAnalysis | null;
  market: DossierMarket | null;
}) {
  // Imutabilidade (D-16/D-96): só recalcula rascunhos; análises fixadas usam exclusivamente as saídas gravadas.
  const draftOutcome = analysis?.status === "draft" ? calculateMaxBid(analysis.inputs) : null;
  const isFixed = analysis?.status === "fixed";

  return (
    <>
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
                  {resolveMaxBidLabel(analysis, draftOutcome)}
                </span>
              </MetaItem>
              <MetaItem label="Valor de venda est.">
                <span className="tabular-nums">{formatOptionalMoney(analysis.inputs.marketValue)}</span>
              </MetaItem>
              <MetaItem label="Total no lance máx.">
                <span className="tabular-nums">{resolveTotalAtMaxBidLabel(analysis, draftOutcome)}</span>
              </MetaItem>
              <MetaItem label="Prazo est. revenda">
                <span className="tabular-nums">
                  {analysis.references.expectedHoldDays !== null ? `${analysis.references.expectedHoldDays} dias` : "—"}
                </span>
              </MetaItem>
            </div>
            <dl className="dossier-card grid grid-cols-2 gap-x-6 gap-y-1.5 text-caption sm:grid-cols-3">
              <CostRow label="Comissão">{formatCommission(analysis.inputs)}</CostRow>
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
                {formatMoneyOrRate(analysis.inputs.riskReserve, analysis.inputs.riskReserveRateBps)}
              </CostRow>
              <CostRow label="Margem desejada">
                {formatMoneyOrRate(analysis.inputs.desiredMargin, analysis.inputs.desiredMarginRateBps)}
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
        {market === null || market.salesCount === 0 ? (
          <p className="text-body text-muted">Sem vendas comparáveis suficientes no catálogo para este veículo.</p>
        ) : (
          <div className="grid gap-1 text-body text-foreground-secondary tabular-nums">
            <p>
              {market.band
                ? `Faixa típica de arremate: ${formatCompactBRL(market.band.low)} a ${formatCompactBRL(market.band.high)} (mediana ${formatCompactBRL(market.band.median)}, ${market.salesCount} vendas).`
                : `${market.salesCount} vendas parecidas registradas (amostra abaixo do mínimo de 5 para faixa).`}
            </p>
            <p className="text-caption text-muted">
              Recorte: {market.scope}.{market.note ? ` ${market.note}` : ""}
            </p>
          </div>
        )}
      </section>
    </>
  );
}
