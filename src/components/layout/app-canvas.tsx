"use client";

import { CircleHelp, Search } from "lucide-react";
import { usePathname } from "next/navigation";
import { type ReactNode, Suspense, useEffect, useRef, useState } from "react";

import { Button, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui";
import { cn } from "@/lib/utils";

import { setCommandPaletteOpen } from "./command-palette-store";
import { setGuideDialogOpen } from "./guide-dialog-store";
import { HeaderRouteContext } from "./header-route-context";
import { MobileNav } from "./mobile-nav";
import type { NavBadges } from "./nav-config";
import { useIsMac } from "./use-is-mac";

/** Reseta o scroll do painel encaixado ao trocar de rota no desktop (o App Router só reseta `window`). */
function ResetCanvasScrollOnNavigate({ canvasRef }: { canvasRef: React.RefObject<HTMLDivElement | null> }) {
  const pathname = usePathname();
  const prevPathname = useRef(pathname);

  useEffect(() => {
    if (prevPathname.current === pathname) return;
    prevPathname.current = pathname;
    if (window.location.hash) return;
    canvasRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname, canvasRef]);

  return null;
}

type AppCanvasProps = {
  account: ReactNode;
  hasSidebarAccount: boolean;
  notifications?: ReactNode;
  badges?: NavBadges;
  followed?: ReactNode;
  nextAuction?: ReactNode;
  children: ReactNode;
};

export function AppCanvas({
  account,
  hasSidebarAccount,
  notifications,
  badges,
  followed,
  nextAuction,
  children,
}: AppCanvasProps) {
  const isMac = useIsMac();
  const [scrolled, setScrolled] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;

    function updateScrolled() {
      const next = (canvas?.scrollTop ?? 0) > 4 || window.scrollY > 4;
      setScrolled((prev) => (prev === next ? prev : next));
    }

    updateScrolled();
    canvas?.addEventListener("scroll", updateScrolled, { passive: true });
    window.addEventListener("scroll", updateScrolled, { passive: true });
    return () => {
      canvas?.removeEventListener("scroll", updateScrolled);
      window.removeEventListener("scroll", updateScrolled);
    };
  }, []);

  return (
    <>
      <div
        ref={canvasRef}
        className="relative z-10 flex min-h-dvh min-w-0 flex-1 flex-col bg-surface lg:h-dvh lg:min-h-0 lg:scroll-pt-12 lg:overflow-y-auto print:block print:h-auto print:min-h-0 print:overflow-visible"
      >
        <header
          className={cn(
            "sticky top-0 z-30 h-12 shrink-0 border-b bg-surface transition-colors duration-150 ease-[var(--ease-out)] motion-reduce:transition-none print:hidden",
            scrolled ? "border-border shadow-xs" : "border-border/80",
          )}
        >
          <div className="mx-auto flex h-full w-full max-w-360 items-center justify-between gap-3 px-4 md:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex shrink-0 items-center lg:hidden">
                <MobileNav badges={badges} followed={followed} nextAuction={nextAuction} />
              </div>
              <Suspense fallback={null}>
                <HeaderRouteContext />
              </Suspense>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-1.5 sm:gap-2">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setCommandPaletteOpen(true)}
                aria-label={isMac ? "Ir para tela ou buscar (⌘K)" : "Ir para tela ou buscar (Ctrl+K)"}
                aria-keyshortcuts="Control+K Meta+K"
                className="size-10 text-muted hover:text-foreground sm:h-9 sm:w-auto sm:gap-1.5 sm:px-2.5 lg:hidden pointer-coarse:h-11 pointer-coarse:min-w-11"
              >
                <Search aria-hidden="true" strokeWidth={1.75} className="size-4" />
                <span className="hidden text-label font-normal sm:inline">Buscar</span>
              </Button>
              <Tooltip delayDuration={200}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setGuideDialogOpen(true)}
                    aria-label="Guia rápido e atalhos (?)"
                    aria-haspopup="dialog"
                    aria-keyshortcuts="?"
                    className="hidden size-9 text-muted hover:text-foreground sm:inline-flex pointer-coarse:size-11"
                  >
                    <CircleHelp aria-hidden="true" strokeWidth={1.75} className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  Guia rápido e atalhos (?)
                </TooltipContent>
              </Tooltip>
              {notifications}
              {hasSidebarAccount ? <div className="lg:hidden">{account}</div> : account}
            </div>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-360 px-4 py-6 outline-none md:px-6 lg:px-8 lg:py-7 print:max-w-none print:p-0"
        >
          {children}
        </main>
      </div>

      <Suspense fallback={null}>
        <ResetCanvasScrollOnNavigate canvasRef={canvasRef} />
      </Suspense>
    </>
  );
}
