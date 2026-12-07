"use client";

import { cn } from "@/lib/utils";

import type { CommandDestination, CommandGroupBucket } from "./command-palette-items";

type CommandPaletteListProps = {
  listboxId: string;
  query: string;
  itemsCount: number;
  groupedItems: readonly CommandGroupBucket[];
  activeIndex: number;
  isMac: boolean;
  onSelectIndex: (index: number) => void;
  onActivate: (destination: CommandDestination) => void;
};

export function CommandPaletteList({
  listboxId,
  query,
  itemsCount,
  groupedItems,
  activeIndex,
  isMac,
  onSelectIndex,
  onActivate,
}: CommandPaletteListProps) {
  return (
    <>
      <div className="max-h-[min(20rem,50dvh)] overflow-y-auto overscroll-contain p-1.5">
        {itemsCount === 0 ? (
          <p role="status" className="px-3 py-8 text-center text-body text-muted">
            Nenhum destino encontrado para “{query}”.
          </p>
        ) : (
          <div id={listboxId} role="listbox" aria-label="Destinos" className="grid gap-2.5">
            {groupedItems.map(({ group, entries }, groupIndex) => {
              const headingId = `${listboxId}-group-${groupIndex}`;
              return (
                <div key={group} role="group" aria-labelledby={headingId} className="grid gap-0.5">
                  <p
                    id={headingId}
                    className="px-2.5 pt-1 pb-0.5 font-mono text-overline font-medium text-muted uppercase"
                  >
                    {group}
                  </p>
                  {entries.map(({ item, index }) => {
                    const Icon = item.icon;
                    const isSelected = index === activeIndex;
                    return (
                      <div
                        key={item.id}
                        id={`${listboxId}-option-${index}`}
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => onSelectIndex(index)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => onActivate(item)}
                        className={cn(
                          "flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-start text-body select-none pointer-coarse:min-h-11",
                          isSelected ? "bg-primary-subtle font-medium text-foreground" : "text-foreground-secondary",
                        )}
                      >
                        <Icon
                          aria-hidden="true"
                          strokeWidth={1.75}
                          className={cn("size-4 shrink-0", isSelected ? "text-foreground" : "text-muted-subtle")}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          <span>{item.label}</span>
                          {item.meta ? (
                            <span className="ml-2 text-caption font-normal text-muted">{item.meta}</span>
                          ) : null}
                        </span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="hidden items-center justify-between gap-3 border-t border-border bg-background px-3.5 py-2 text-caption text-muted sm:flex">
        <span className="flex items-center gap-3">
          <span>
            <kbd className="font-mono text-foreground-secondary">↑↓</kbd> navegar
          </span>
          <span>
            <kbd className="font-mono text-foreground-secondary">↵</kbd> abrir
          </span>
          <span>
            <kbd className="font-mono text-foreground-secondary">Esc</kbd> fechar
          </span>
        </span>
        <span className="flex items-center gap-3">
          <span>
            <kbd className="font-mono text-foreground-secondary">{isMac ? "⌘B" : "Ctrl+B"}</kbd> barra lateral
          </span>
          <span>
            <kbd className="font-mono text-foreground-secondary">?</kbd> guia
          </span>
        </span>
      </div>
    </>
  );
}
