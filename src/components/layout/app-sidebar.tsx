"use client";

import { PanelLeftClose, PanelLeftOpen, Search } from "lucide-react";
import { type ReactNode, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui";
import { cn } from "@/lib/utils";

import { Brand } from "./brand";
import { CollapsedFollowedMenu } from "./collapsed-followed-menu";
import { setCommandPaletteOpen } from "./command-palette-store";
import { HideOnDashboard } from "./hide-on-dashboard";
import { isEditableTarget } from "./keyboard";
import type { NavBadges } from "./nav-config";
import { NavLinks } from "./nav-links";
import { getSidebarServerSnapshot, getSidebarSnapshot, setSidebarCollapsed, subscribeSidebar } from "./sidebar-store";
import { useIsMac } from "./use-is-mac";

type AppSidebarProps = {
  badges?: NavBadges;
  followed?: ReactNode;
  nextAuction?: ReactNode;
  sidebarAccount?: ReactNode;
};

export function AppSidebar({ badges, followed, nextAuction, sidebarAccount }: AppSidebarProps) {
  const collapsed = useSyncExternalStore(subscribeSidebar, getSidebarSnapshot, getSidebarServerSnapshot);
  const isMac = useIsMac();
  const [sidebarFade, setSidebarFade] = useState({ top: false, bottom: false });
  const [sidebarTransitionReady, setSidebarTransitionReady] = useState(false);
  const [sidebarAnimate, setSidebarAnimate] = useState(true);
  const sidebarNavRef = useRef<HTMLDivElement>(null);
  const sidebarContentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setSidebarTransitionReady(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (isEditableTarget(event.target)) return;
      if (event.altKey || event.shiftKey) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "b") return;
      if (!window.matchMedia("(min-width: 64rem)").matches) return;
      event.preventDefault();
      // Atalhos de teclado devem responder instantaneamente, sem animação de largura (DESIGN.md).
      setSidebarAnimate(false);
      setSidebarCollapsed(!getSidebarSnapshot());
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const nav = sidebarNavRef.current;
    if (!nav) return;

    function updateFade() {
      if (!nav) return;
      const top = nav.scrollTop > 4;
      const bottom = nav.scrollTop + nav.clientHeight < nav.scrollHeight - 4;
      setSidebarFade((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    }

    updateFade();
    nav.addEventListener("scroll", updateFade, { passive: true });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateFade) : null;
    observer?.observe(nav);
    if (sidebarContentRef.current) {
      observer?.observe(sidebarContentRef.current);
    }
    return () => {
      nav.removeEventListener("scroll", updateFade);
      observer?.disconnect();
    };
  }, [collapsed]);

  const sidebarMaskClass = sidebarScrollMask(sidebarFade);

  return (
    <aside
      aria-label="Navegação lateral"
      data-collapsed={collapsed ? "true" : "false"}
      className={cn(
        "sticky top-0 z-40 hidden h-dvh shrink-0 flex-col border-r border-border bg-background lg:flex print:hidden",
        sidebarTransitionReady &&
          sidebarAnimate &&
          "transition-[width] duration-220 ease-[var(--ease-out)] motion-reduce:transition-none",
        collapsed ? "w-14" : "w-66",
      )}
    >
      <div
        className={cn(
          "flex h-12 shrink-0 items-center",
          collapsed ? "justify-center px-2.5" : "justify-between pr-2.5 pl-4",
        )}
      >
        <Tooltip delayDuration={180} open={collapsed ? undefined : false}>
          <TooltipTrigger asChild>
            <Brand href="/dashboard" compact={collapsed} />
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>
            Início — Leilão Tracker
          </TooltipContent>
        </Tooltip>

        {!collapsed ? (
          <Tooltip delayDuration={200}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => {
                  setSidebarAnimate(true);
                  setSidebarCollapsed(true);
                }}
                aria-label="Recolher barra lateral"
                aria-expanded={true}
                aria-controls="sidebar-nav"
                aria-keyshortcuts="Control+B Meta+B"
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] outline-none hover:bg-primary-subtle hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100 pointer-coarse:size-11"
              >
                <PanelLeftClose aria-hidden="true" strokeWidth={1.75} className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              Recolher barra lateral ({isMac ? "⌘B" : "Ctrl+B"})
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>

      <SidebarTopActions
        collapsed={collapsed}
        isMac={isMac}
        onExpand={() => {
          setSidebarAnimate(true);
          setSidebarCollapsed(false);
        }}
      />

      {/* Padding lateral fixo (px-2.5 = 10px) mantém os ícones ancorados no mesmo eixo X durante a animação */}
      <div
        ref={sidebarNavRef}
        id="sidebar-nav"
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain px-2.5 py-2.5",
          !collapsed && "[scrollbar-gutter:stable]",
          sidebarMaskClass,
        )}
      >
        <div ref={sidebarContentRef} className="flex min-h-full flex-col gap-5">
          <nav aria-label="Principal" className="w-full">
            <NavLinks badges={badges} collapsed={collapsed} />
            {collapsed ? (
              <Suspense fallback={null}>
                <CollapsedFollowedMenu />
              </Suspense>
            ) : null}
          </nav>

          {/* Extras removidos do fluxo no modo colapsado para evitar scroll fantasma na rail */}
          <div inert={collapsed || undefined} className={collapsed ? "hidden" : "flex min-h-0 flex-1 flex-col gap-5"}>
            <div className="w-full min-w-0">
              <Suspense fallback={followed}>
                <HideOnDashboard>{followed}</HideOnDashboard>
              </Suspense>
            </div>
            {nextAuction ? (
              <div className="mt-auto grid w-full min-w-0 grid-cols-1 gap-2.5 pt-2">
                <Suspense fallback={nextAuction}>
                  <HideOnDashboard>{nextAuction}</HideOnDashboard>
                </Suspense>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {sidebarAccount ? <div className="shrink-0 border-t border-border/70 px-2.5 py-2">{sidebarAccount}</div> : null}
    </aside>
  );
}

function sidebarScrollMask(fade: { top: boolean; bottom: boolean }): string | undefined {
  if (fade.top && fade.bottom) {
    return "[mask-image:linear-gradient(to_bottom,transparent,black_16px,black_calc(100%-16px),transparent)]";
  }
  if (fade.top) return "[mask-image:linear-gradient(to_bottom,transparent,black_16px,black)]";
  if (fade.bottom) return "[mask-image:linear-gradient(to_bottom,black,black_calc(100%-16px),transparent)]";
  return undefined;
}

function SidebarTopActions({
  collapsed,
  isMac,
  onExpand,
}: {
  collapsed: boolean;
  isMac: boolean;
  onExpand: () => void;
}) {
  return (
    <div className="grid shrink-0 gap-1.5 px-2.5 pt-2 pb-1">
      {collapsed ? (
        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={onExpand}
              aria-label="Expandir barra lateral"
              aria-expanded={false}
              aria-controls="sidebar-nav"
              aria-keyshortcuts="Control+B Meta+B"
              className="inline-flex h-9 w-full shrink-0 items-center justify-center rounded-md text-muted transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] outline-none hover:bg-primary-subtle hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100 pointer-coarse:h-11"
            >
              <PanelLeftOpen aria-hidden="true" strokeWidth={1.75} className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            Expandir barra lateral ({isMac ? "⌘B" : "Ctrl+B"})
          </TooltipContent>
        </Tooltip>
      ) : null}
      <Tooltip delayDuration={180} open={collapsed ? undefined : false}>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            aria-label={isMac ? "Ir para tela ou buscar (⌘K)" : "Ir para tela ou buscar (Ctrl+K)"}
            aria-keyshortcuts="Control+K Meta+K"
            className={cn(
              "flex h-9 w-full items-center rounded-md border border-border bg-surface text-label text-muted transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] outline-none hover:border-border-strong hover:bg-surface-subtle hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 pointer-coarse:h-11",
              collapsed ? "justify-center px-0" : "justify-between gap-2 px-2.5",
            )}
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <Search aria-hidden="true" strokeWidth={1.75} className="size-4 shrink-0 text-muted-subtle" />
              {!collapsed ? <span className="truncate">Buscar…</span> : null}
            </span>
            {!collapsed ? (
              <kbd className="shrink-0 rounded-sm border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-caption leading-none text-muted">
                {isMac ? "⌘K" : "Ctrl K"}
              </kbd>
            ) : null}
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={10}>
          Buscar ({isMac ? "⌘K" : "Ctrl+K"})
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
