"use client";

import { Search, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui";

import { getAdminRoleServerSnapshot, getAdminRoleSnapshot, subscribeAdminRole } from "./admin-role-store";
import { buildCommandPaletteItems, type CommandDestination, findStaticDestination } from "./command-palette-items";
import { CommandPaletteList } from "./command-palette-list";
import {
  getRecentsServerSnapshot,
  getRecentsSnapshot,
  recordRecent,
  subscribeRecents,
} from "./command-palette-recents";
import {
  getCommandItemsServerSnapshot,
  getCommandItemsSnapshot,
  getCommandOpenServerSnapshot,
  getCommandOpenSnapshot,
  setCommandPaletteOpen,
  subscribeCommandItems,
  subscribeCommandOpen,
} from "./command-palette-store";
import { setGuideDialogOpen } from "./guide-dialog-store";
import { useIsMac } from "./use-is-mac";

/**
 * Sincroniza mudanças de rota com a paleta: registra recentes e fecha/limpa a busca ao sair da rota
 * (evita que `<Activity>` mantenha a paleta aberta ao navegar pelo histórico, D-105).
 */
function CommandPaletteRouteSync({ onNavigateAway }: { onNavigateAway: () => void }) {
  const pathname = usePathname();
  const quickItems = useSyncExternalStore(
    subscribeCommandItems,
    getCommandItemsSnapshot,
    getCommandItemsServerSnapshot,
  );
  const prevPathname = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname || pathname === prevPathname.current) return;
    const isRouteChange = prevPathname.current !== null;
    prevPathname.current = pathname;
    if (isRouteChange) {
      onNavigateAway();
    }
    const match = findStaticDestination(pathname);
    if (match?.href) {
      recordRecent({ href: match.href, label: match.label, meta: match.meta });
      return;
    }
    const quickMatch = quickItems.find((entry) => entry.href === pathname);
    if (quickMatch) {
      recordRecent({ href: quickMatch.href, label: quickMatch.label, meta: quickMatch.meta });
    }
  }, [pathname, quickItems, onNavigateAway]);

  return null;
}

/**
 * Paleta de salto rápido (`⌘K` / `Ctrl+K`).
 * Sem animação de entrada/saída (emil-design-eng: ações de teclado frequentes devem ser instantâneas).
 */
export function CommandPalette() {
  const router = useRouter();
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const isMac = useIsMac();
  const open = useSyncExternalStore(subscribeCommandOpen, getCommandOpenSnapshot, getCommandOpenServerSnapshot);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const recents = useSyncExternalStore(subscribeRecents, getRecentsSnapshot, getRecentsServerSnapshot);
  const isAdmin = useSyncExternalStore(subscribeAdminRole, getAdminRoleSnapshot, getAdminRoleServerSnapshot);
  const quickItems = useSyncExternalStore(
    subscribeCommandItems,
    getCommandItemsSnapshot,
    getCommandItemsServerSnapshot,
  );

  const { trimmedQuery, items, groupedItems } = buildCommandPaletteItems({
    query,
    isAdmin,
    recents,
    quickItems,
  });

  const activeIndex = items.length > 0 ? Math.min(selectedIndex, items.length - 1) : -1;
  const activeOptionId = activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined;

  useEffect(() => {
    if (!open || !activeOptionId) return;
    document.getElementById(activeOptionId)?.scrollIntoView({ block: "nearest" });
  }, [open, activeOptionId]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.altKey || event.shiftKey) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (getCommandOpenSnapshot()) {
          setQuery("");
          setSelectedIndex(0);
          setCommandPaletteOpen(false);
        } else {
          setGuideDialogOpen(false);
          setCommandPaletteOpen(true);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function handleOpenChange(next: boolean) {
    if (!next) {
      setQuery("");
      setSelectedIndex(0);
    } else {
      setGuideDialogOpen(false);
    }
    setCommandPaletteOpen(next);
  }

  function activateDestination(destination: CommandDestination) {
    handleOpenChange(false);
    if (destination.action === "open-guide") {
      setGuideDialogOpen(true);
      return;
    }
    if (destination.href) {
      if (destination.group !== "Buscar") {
        recordRecent({ href: destination.href, label: destination.label, meta: destination.meta });
      }
      router.push(destination.href);
    }
  }

  return (
    <>
      <Suspense fallback={null}>
        <CommandPaletteRouteSync onNavigateAway={() => handleOpenChange(false)} />
      </Suspense>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          hideClose
          instant
          className="top-[8%] max-w-132 translate-y-0 gap-0 overflow-hidden p-0 sm:top-[18%]"
        >
          <DialogTitle className="sr-only">Navegação rápida</DialogTitle>
          <DialogDescription className="sr-only">
            Digite para filtrar telas do Leilão Tracker ou buscar um veículo ou lote, e pressione Enter para abrir.
          </DialogDescription>
          <div className="flex items-center gap-2 border-b border-border px-3.5">
            <Search aria-hidden="true" className="size-4 shrink-0 text-muted" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={items.length > 0}
              aria-controls={items.length > 0 ? listboxId : undefined}
              aria-autocomplete="list"
              aria-activedescendant={activeOptionId}
              autoFocus
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setSelectedIndex(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setSelectedIndex((current) => (items.length > 0 ? (current + 1) % items.length : 0));
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setSelectedIndex((current) => (items.length > 0 ? (current - 1 + items.length) % items.length : 0));
                } else if (event.key === "Enter" && activeIndex >= 0) {
                  event.preventDefault();
                  const item = items[activeIndex];
                  if (item) activateDestination(item);
                }
              }}
              placeholder="Ir para uma tela ou digitar para buscar veículo/lote…"
              aria-label="Ir para uma tela ou buscar veículo ou lote"
              className="h-11 w-full bg-transparent text-base text-foreground outline-none placeholder:text-placeholder sm:text-body"
            />
            {query.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setSelectedIndex(0);
                  inputRef.current?.focus();
                }}
                aria-label="Limpar busca"
                className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors outline-none hover:bg-surface-subtle hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent pointer-coarse:size-11"
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            ) : null}
            <DialogClose
              aria-label="Fechar busca"
              className="hidden min-h-7 items-center rounded-sm border border-border-strong bg-background px-2 font-mono text-caption text-muted transition-colors outline-none hover:bg-surface-subtle hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent sm:inline-flex pointer-coarse:hidden"
            >
              ESC
            </DialogClose>
            <DialogClose
              aria-label="Fechar busca"
              className="-mr-1.5 flex size-10 shrink-0 items-center justify-center rounded-md text-muted transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] outline-none hover:bg-surface-subtle hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent active:scale-[0.97] sm:hidden pointer-coarse:flex pointer-coarse:size-11"
            >
              <X aria-hidden="true" className="size-4.5" />
            </DialogClose>
          </div>

          <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
            {trimmedQuery.length > 0 && items.length > 0
              ? items.length === 1
                ? "1 resultado encontrado"
                : `${items.length} resultados encontrados`
              : ""}
          </span>

          <CommandPaletteList
            listboxId={listboxId}
            query={query}
            itemsCount={items.length}
            groupedItems={groupedItems}
            activeIndex={activeIndex}
            isMac={isMac}
            onSelectIndex={setSelectedIndex}
            onActivate={activateDestination}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
