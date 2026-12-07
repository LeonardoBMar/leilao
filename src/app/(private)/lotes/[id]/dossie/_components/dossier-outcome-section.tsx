import { EXPENSE_CATEGORY_LABELS, POST_AUCTION_STATUS_LABELS } from "@/features/post-auction/labels";
import type { getLotPostAuctionContext } from "@/features/post-auction/queries";
import type { getLotResultContext } from "@/features/results/queries";
import { formatBRL, formatCalendarDate, formatDate, formatRatio } from "@/lib/format";

import { formatOptionalMoney, MetaItem } from "./dossier-header";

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

type DossierResult = Awaited<ReturnType<typeof getLotResultContext>>;
type DossierPostAuction = NonNullable<Awaited<ReturnType<typeof getLotPostAuctionContext>>>;

export function DossierOutcomeSection({
  resultContext,
  postAuction,
}: {
  resultContext: DossierResult | null;
  postAuction: DossierPostAuction | null;
}) {
  if (!resultContext?.current && !postAuction) return null;

  return (
    <section className="grid gap-3 border-b border-border pb-4">
      <h2 className="dossier-heading text-heading-3 text-foreground">Resultado e pós-arremate</h2>
      {resultContext?.current ? (
        <dl className="dossier-card grid grid-cols-2 gap-x-6 gap-y-2 text-body sm:grid-cols-4">
          <MetaItem label="Desfecho do lote">{OUTCOME_LABELS[resultContext.current.outcome]}</MetaItem>
          <MetaItem label="Participação">{PERSONAL_OUTCOME_LABELS[resultContext.current.personalOutcome]}</MetaItem>
          <MetaItem label="Lance final">
            <span className="tabular-nums">{formatOptionalMoney(resultContext.current.finalBid)}</span>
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
  );
}
