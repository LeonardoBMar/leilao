import { ArrowLeft } from "lucide-react";

import { ButtonLink } from "@/components/ui";
import { PrintDossierButton } from "@/features/lots/components/print-dossier-button";
import type { getLot } from "@/features/lots/queries";
import { formatBRL, formatDateTime, formatKm } from "@/lib/format";

export type DossierLot = NonNullable<Awaited<ReturnType<typeof getLot>>>;

export function MetaItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="text-body text-foreground">{children}</dd>
    </div>
  );
}

export function CostRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-border/60 py-1">
      <dt className="text-muted">{label}</dt>
      <dd className="font-medium text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

export function formatOptionalMoney(value: Parameters<typeof formatBRL>[0] | null): string {
  return value === null ? "—" : formatBRL(value);
}

export function DossierHeader({ lot, generatedAt }: { lot: DossierLot; generatedAt: Date }) {
  const title = `${lot.brand} ${lot.model} ${lot.modelYear}`;

  return (
    <>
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
    </>
  );
}
