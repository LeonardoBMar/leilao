"use client";

import { Clock, ExternalLink, Eye, MapPin } from "lucide-react";
import { useRef, useState } from "react";

import { RelistHistoryBlock } from "@/components/listings/relist-history-block";
import {
  Button,
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DrawerBody,
  DrawerContent,
} from "@/components/ui";
import { formatDateTime, formatKm } from "@/lib/format";

import type { ListingListItem } from "../types";
import {
  QuickDrawerConditionList,
  QuickDrawerEstimateSummary,
  QuickDrawerFooterActions,
  QuickDrawerPhoto,
} from "./listing-quick-drawer-sections";

type ListingQuickDrawerProps = {
  item: ListingListItem;
  /** Gatilho customizado (ex.: título clicável); sem ele, renderiza o botão "Inspecionar". */
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
};

/**
 * Gaveta de pré-visualização rápida de um anúncio do catálogo: reúne foto, condição, leitura financeira
 * e a escolha direta entre salvar na fila ou abrir o rascunho em um clique.
 */
export function ListingQuickDrawer({
  item,
  trigger,
  open: controlledOpen,
  onOpenChange,
  onCloseAutoFocus,
}: ListingQuickDrawerProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [isFooterBusy, setIsFooterBusy] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = onOpenChange ?? setUncontrolledOpen;
  const isOpen = item.status === "open";
  const bid = isOpen ? (item.currentBid ?? item.minimumBid) : item.finalBid;
  const details = [item.mileageKm === null ? null : formatKm(item.mileageKm), item.fuel, item.recoveryType].filter(
    Boolean,
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger !== null ? (
        <DialogTrigger asChild>
          {trigger ?? (
            <Button type="button" variant="ghost" size="sm" className="w-fit">
              <Eye aria-hidden="true" />
              Inspecionar
            </Button>
          )}
        </DialogTrigger>
      ) : null}
      <DrawerContent side="responsive" className="md:max-w-lg" onCloseAutoFocus={onCloseAutoFocus}>
        <div className="border-b border-border px-5 py-4 md:px-6">
          <DialogHeader>
            <p className="font-mono text-overline text-muted uppercase">
              {[item.lotNumber ? `Lote ${item.lotNumber}` : null, item.sourceName].filter(Boolean).join(" · ")}
            </p>
            <DialogTitle>
              {item.title}
              {item.modelYear ? <span className="font-medium text-muted tabular-nums"> {item.modelYear}</span> : null}
            </DialogTitle>
            {details.length > 0 ? (
              <DialogDescription>{details.join(" · ")}</DialogDescription>
            ) : (
              <DialogDescription className="sr-only">Detalhes e estimativa do anúncio.</DialogDescription>
            )}
          </DialogHeader>
        </div>

        <DrawerBody className="gap-5">
          <QuickDrawerPhoto item={item} isOpen={isOpen} />
          <QuickDrawerConditionList item={item} />
          <RelistHistoryBlock history={item.relist} variant="detailed" />
          <QuickDrawerEstimateSummary item={item} isOpen={isOpen} bid={bid} />

          <dl className="grid gap-2 border-t border-border pt-4 text-label font-normal text-foreground-secondary">
            {item.auctionName ? (
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Leilão</dt>
                <dd className="text-right text-foreground">{item.auctionName}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4">
              <dt className="flex items-center gap-1.5 text-muted">
                <Clock aria-hidden="true" className="size-3.5" />
                {isOpen ? "Encerra" : "Encerrou"}
              </dt>
              <dd className="text-right tabular-nums">{item.endsAt ? formatDateTime(item.endsAt) : "—"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="flex items-center gap-1.5 text-muted">
                <MapPin aria-hidden="true" className="size-3.5" />
                Pátio
              </dt>
              <dd className="text-right tabular-nums">
                {item.city && item.state ? `${item.city}/${item.state}` : "Local não informado"}
                {item.distanceKm === null ? null : ` · ${Math.round(item.distanceKm)} km`}
              </dd>
            </div>
          </dl>

          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-10 w-fit items-center gap-1 rounded-sm text-label text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-2 focus-visible:outline-transparent pointer-coarse:min-h-11"
          >
            Ver lote no {item.sourceName}
            <ExternalLink aria-hidden="true" className="size-3.5" />
            <span className="sr-only">(abre em nova aba)</span>
          </a>
        </DrawerBody>

        <QuickDrawerFooterActions
          item={item}
          isFooterBusy={isFooterBusy}
          onBusyChange={setIsFooterBusy}
          onClose={() => setOpen(false)}
        />
      </DrawerContent>
    </Dialog>
  );
}

type CompactListingInspectProps = {
  item: ListingListItem;
  fullTitle: string;
  media: React.ReactNode;
  title: React.ReactNode;
  content: React.ReactNode;
  actions: React.ReactNode;
};

/**
 * Permite abrir a mesma instância de `ListingQuickDrawer` clicando tanto na miniatura quanto no título do
 * `CompactCard`, mantendo apenas 1 parada de teclado (título) e 1 árvore de Dialog.
 */
export function CompactListingInspect({ item, fullTitle, media, title, content, actions }: CompactListingInspectProps) {
  const [open, setOpen] = useState(false);
  const titleButtonRef = useRef<HTMLButtonElement>(null);

  return (
    <article className="grid w-full grid-cols-[5.25rem_minmax(0,1fr)] gap-x-3.5 gap-y-2.5 sm:grid-cols-[6.5rem_minmax(0,1fr)]">
      <div
        aria-hidden="true"
        onClick={() => setOpen(true)}
        className="group relative aspect-4/3 cursor-pointer overflow-clip rounded-md bg-surface-subtle transition-[box-shadow,opacity] duration-150 ease-[var(--ease-out)] hover:ring-1 hover:ring-border-strong motion-reduce:transition-none sm:row-span-2"
      >
        {media}
      </div>
      <div className="grid min-w-0 gap-2">
        <div className="grid min-w-0 gap-1">
          <h3 className="min-w-0 text-body font-semibold text-foreground">
            <button
              ref={titleButtonRef}
              type="button"
              aria-haspopup="dialog"
              title={`Inspecionar ${fullTitle}`}
              onClick={() => setOpen(true)}
              className="group -my-1.5 inline-flex min-h-10 max-w-full cursor-pointer items-center gap-1 rounded-sm py-1.5 text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-2 focus-visible:outline-transparent pointer-coarse:min-h-11"
            >
              {title}
              <span className="sr-only"> — inspecionar detalhes</span>
            </button>
          </h3>
          {content}
        </div>
      </div>
      <div className="col-span-full flex flex-wrap items-center gap-2 sm:col-start-2">{actions}</div>
      <ListingQuickDrawer
        item={item}
        trigger={null}
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          titleButtonRef.current?.focus();
        }}
      />
    </article>
  );
}
