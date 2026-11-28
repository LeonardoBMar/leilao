"use client";

import {
  Activity,
  BellRing,
  Calculator,
  ChartColumn,
  ChevronRight,
  Database,
  Filter,
  Gavel,
  House,
  type LucideIcon,
  Radar,
  Settings,
  SlidersHorizontal,
} from "lucide-react";
import { LayoutGroup, m } from "motion/react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense, useEffect, useId, useState, useSyncExternalStore } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  toast,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui";
import { MOTION_SPRING } from "@/lib/motion";
import { cn } from "@/lib/utils";

import { getAdminRoleServerSnapshot, getAdminRoleSnapshot, subscribeAdminRole } from "./admin-role-store";
import {
  clearRememberedFilter,
  lastFiltersServerSnapshot,
  lastFiltersSnapshot,
  rememberFilters,
  subscribeLastFilters,
} from "./last-filters";

/** `sections`: outras rotas que pertencem ao item (a ficha do lote e a análise ficam em "Minhas análises"). */
type NavItem = { href: Route; label: string; icon: LucideIcon; sections?: readonly string[] };

// Ordem do DESIGN.md §9.
export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/dashboard", label: "Início", icon: House },
  { href: "/leiloes", label: "Leilões", icon: Gavel },
  { href: "/minhas-analises", label: "Minhas análises", icon: Calculator, sections: ["/lotes", "/analise"] },
  { href: "/monitores", label: "Monitores", icon: Radar },
  { href: "/alertas", label: "Alertas", icon: BellRing },
  { href: "/mercado", label: "Mercado", icon: ChartColumn },
];

export const SYSTEM_NAV_ITEMS: readonly NavItem[] = [
  { href: "/sistema", label: "Coleta", icon: Activity },
  { href: "/sistema/fipe", label: "Correções FIPE", icon: Database },
];

/** Conteúdo ao lado do item, renderizado no servidor (ex.: contador de alertas não lidos, DESIGN.md §9). */
export type NavBadges = Partial<Record<Route, ReactNode>>;

type NavLinksProps = {
  onNavigate?: () => void;
  badges?: NavBadges;
  collapsed?: boolean;
};

/**
 * `usePathname()` é dado de URL: em rotas dinâmicas não existe no pré-render e precisa de <Suspense>.
 * O fallback é a mesma lista sem destaque, então a casca estática já traz a navegação completa.
 */
export function NavLinks({ onNavigate, badges, collapsed = false }: NavLinksProps) {
  return (
    <Suspense fallback={<NavList pathname={null} onNavigate={onNavigate} badges={badges} collapsed={collapsed} />}>
      <ActiveNavList onNavigate={onNavigate} badges={badges} collapsed={collapsed} />
    </Suspense>
  );
}

/** Também lembra os filtros de cada lista: o item do menu volta à última busca (D-55). */
function ActiveNavList({ onNavigate, badges, collapsed }: NavLinksProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const saved = useSyncExternalStore(subscribeLastFilters, lastFiltersSnapshot, lastFiltersServerSnapshot);

  useEffect(() => {
    rememberFilters(pathname, searchParams);
  }, [pathname, searchParams]);

  return <NavList pathname={pathname} onNavigate={onNavigate} badges={badges} saved={saved} collapsed={collapsed} />;
}

function NavList({
  pathname,
  onNavigate,
  badges,
  saved,
  collapsed = false,
}: NavLinksProps & { pathname: string | null; saved?: Readonly<Record<string, string>> }) {
  const router = useRouter();
  const groupId = useId();
  const systemListId = useId();
  const isAdmin = useSyncExternalStore(subscribeAdminRole, getAdminRoleSnapshot, getAdminRoleServerSnapshot);
  const isPreferencesActive =
    pathname !== null && (pathname === "/sistema/preferencias" || pathname.startsWith("/sistema/preferencias/"));
  const isSystemActive =
    pathname !== null && !isPreferencesActive && (pathname === "/sistema" || pathname.startsWith("/sistema/"));
  const [systemOpenOverride, setSystemOpenOverride] = useState<{ pathname: string | null; open: boolean } | null>(null);
  const systemOpen =
    systemOpenOverride && systemOpenOverride.pathname === pathname ? systemOpenOverride.open : isSystemActive;

  const list = (
    <LayoutGroup id={groupId}>
      <ul className="grid gap-0.5">
        {NAV_ITEMS.map(({ href, label, icon: Icon, sections = [] }) => {
          const isActive =
            pathname !== null &&
            [href, ...sections].some((section) => pathname === section || pathname.startsWith(`${section}/`));
          const target = savedHref(saved?.[href], href);
          const hasRestoredQuery = !isActive && target !== href && target.includes("?");

          return (
            <li key={href}>
              <Tooltip delayDuration={180} open={collapsed ? undefined : false}>
                <TooltipTrigger asChild>
                  <Link
                    href={target}
                    onClick={() => {
                      onNavigate?.();
                      if (hasRestoredQuery) {
                        toast.info(`Filtros anteriores restaurados em ${label}.`, {
                          action: {
                            label: "Limpar",
                            onClick: () => {
                              clearRememberedFilter(href);
                              router.push(href);
                            },
                          },
                        });
                      }
                    }}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "group relative flex h-10 items-center gap-2.5 overflow-clip rounded-md px-2.5 text-label font-medium whitespace-nowrap text-foreground-secondary transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 lg:h-9 pointer-coarse:h-11",
                      isActive ? "font-semibold text-foreground" : "hover:bg-primary-subtle/70 hover:text-foreground",
                    )}
                  >
                    {isActive ? (
                      <m.span
                        aria-hidden="true"
                        layoutId="nav-active-pill"
                        transition={MOTION_SPRING}
                        className="pointer-events-none absolute inset-0 rounded-md bg-primary-subtle ring-1 ring-border ring-inset"
                      />
                    ) : null}
                    <Icon
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className={cn(
                        "relative z-10 size-4 shrink-0 text-muted-subtle transition-colors duration-120 group-hover:text-foreground motion-reduce:transition-none",
                        isActive && "text-foreground",
                      )}
                    />
                    <span className={collapsed ? "sr-only" : "relative z-10 truncate"}>{label}</span>
                    {hasRestoredQuery ? (
                      <>
                        <span className="sr-only"> (com filtros salvos)</span>
                        {!collapsed ? (
                          <Filter
                            aria-hidden="true"
                            className="relative z-10 ml-auto size-3 shrink-0 text-muted-subtle"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute bottom-1.5 left-1.5 size-1.5 rounded-full bg-muted ring-2 ring-background"
                          />
                        )}
                      </>
                    ) : null}
                    {badges?.[href] ? (
                      <>
                        <span className="sr-only"> </span>
                        <span
                          data-collapsed={collapsed ? "true" : "false"}
                          className={cn(
                            "z-10 empty:hidden",
                            collapsed
                              ? "pointer-events-none absolute top-1.5 right-1.5"
                              : "relative ml-auto transition-opacity duration-150 motion-reduce:transition-none",
                          )}
                        >
                          {badges[href]}
                        </span>
                      </>
                    ) : null}
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={10} className="inline-flex items-center gap-2">
                  <span>{label}</span>
                  {hasRestoredQuery ? <span className="text-white/75">· Filtros salvos</span> : null}
                  {badges?.[href] ? <span className="empty:hidden">{badges[href]}</span> : null}
                </TooltipContent>
              </Tooltip>
            </li>
          );
        })}
      </ul>

      {/* Configurações visível para todos os usuários; bloco operacional Sistema exclusivo para ADMIN (D-90, D-101) */}
      <div className={cn("grid gap-1", collapsed ? "mt-3 border-t border-border/70 pt-3" : "mt-5")}>
        {!collapsed ? (
          <p className="px-2.5 pb-0.5 font-mono text-overline font-medium text-muted uppercase">Configurações</p>
        ) : null}
        <ul className="grid gap-0.5">
          <li>
            <Tooltip delayDuration={180} open={collapsed ? undefined : false}>
              <TooltipTrigger asChild>
                <Link
                  href="/sistema/preferencias"
                  onClick={() => onNavigate?.()}
                  aria-current={isPreferencesActive ? "page" : undefined}
                  className={cn(
                    "group relative flex h-10 items-center gap-2.5 overflow-clip rounded-md px-2.5 text-label font-medium whitespace-nowrap text-foreground-secondary transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 lg:h-9 pointer-coarse:h-11",
                    isPreferencesActive
                      ? "font-semibold text-foreground"
                      : "hover:bg-primary-subtle/70 hover:text-foreground",
                  )}
                >
                  {isPreferencesActive ? (
                    <m.span
                      aria-hidden="true"
                      layoutId="nav-active-pill"
                      transition={MOTION_SPRING}
                      className="pointer-events-none absolute inset-0 rounded-md bg-primary-subtle ring-1 ring-border ring-inset"
                    />
                  ) : null}
                  <SlidersHorizontal
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className={cn(
                      "relative z-10 size-4 shrink-0 text-muted-subtle transition-colors duration-120 group-hover:text-foreground motion-reduce:transition-none",
                      isPreferencesActive && "text-foreground",
                    )}
                  />
                  <span className={collapsed ? "sr-only" : "relative z-10 truncate"}>Preferências</span>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={10}>
                Preferências
              </TooltipContent>
            </Tooltip>
          </li>
        </ul>

        {!isAdmin ? null : (
          <div className={cn("grid gap-1", !collapsed && "mt-4")}>
            {!collapsed ? (
              <p className="px-2.5 pb-0.5 font-mono text-overline font-medium text-muted uppercase">Administração</p>
            ) : null}
            {collapsed ? (
              <DropdownMenu>
                <Tooltip delayDuration={180}>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label="Sistema"
                        aria-current={isSystemActive ? "true" : undefined}
                        className={cn(
                          "group relative flex h-9 w-full items-center gap-2.5 overflow-clip rounded-md px-2.5 text-label font-medium whitespace-nowrap text-foreground-secondary transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 pointer-coarse:h-11",
                          isSystemActive
                            ? "font-semibold text-foreground"
                            : "hover:bg-primary-subtle/70 hover:text-foreground",
                        )}
                      >
                        {isSystemActive ? (
                          <m.span
                            aria-hidden="true"
                            layoutId="nav-active-pill"
                            transition={MOTION_SPRING}
                            className="pointer-events-none absolute inset-0 rounded-md bg-primary-subtle ring-1 ring-border ring-inset"
                          />
                        ) : null}
                        <Settings
                          aria-hidden="true"
                          strokeWidth={1.75}
                          className={cn(
                            "relative z-10 size-4 shrink-0 text-muted-subtle transition-colors duration-120 group-hover:text-foreground motion-reduce:transition-none",
                            isSystemActive && "text-foreground",
                          )}
                        />
                      </button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent side="right" sideOffset={10}>
                    Sistema
                  </TooltipContent>
                </Tooltip>
                <DropdownMenuContent side="right" align="end" sideOffset={10} className="w-48">
                  <DropdownMenuLabel className="text-overline font-medium text-muted">Sistema</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {SYSTEM_NAV_ITEMS.map(({ href, label, icon: SubIcon }) => {
                    const isSubActive =
                      href === "/sistema"
                        ? pathname === href
                        : pathname === href || (pathname?.startsWith(`${href}/`) ?? false);
                    return (
                      <DropdownMenuItem key={href} asChild>
                        <Link
                          href={href}
                          onClick={() => onNavigate?.()}
                          aria-current={isSubActive ? "page" : undefined}
                          className={cn(isSubActive && "font-semibold text-foreground")}
                        >
                          <SubIcon aria-hidden="true" className="text-muted" />
                          {label}
                        </Link>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <div className="grid gap-1">
                <button
                  type="button"
                  onClick={() => setSystemOpenOverride({ pathname, open: !systemOpen })}
                  aria-expanded={systemOpen}
                  aria-controls={systemListId}
                  aria-current={isSystemActive && !systemOpen ? "true" : undefined}
                  className={cn(
                    "group relative flex h-10 w-full items-center gap-2.5 overflow-clip rounded-md px-2.5 text-left text-label font-medium whitespace-nowrap text-foreground-secondary transition-[background-color,color] duration-150 ease-[var(--ease-out)] outline-none hover:bg-primary-subtle/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent motion-reduce:transition-none lg:h-9 pointer-coarse:h-11",
                    isSystemActive && "font-semibold text-foreground",
                  )}
                >
                  <Settings
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className={cn(
                      "size-4 shrink-0 text-muted-subtle transition-colors duration-120 group-hover:text-foreground motion-reduce:transition-none",
                      isSystemActive && "text-foreground",
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">Sistema</span>
                  <ChevronRight
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className={cn(
                      "size-3.5 shrink-0 text-muted-subtle transition-transform duration-150 ease-[var(--ease-out)] motion-reduce:transition-none",
                      systemOpen && "rotate-90",
                    )}
                  />
                </button>

                {systemOpen ? (
                  <ul id={systemListId} className="ml-4.5 grid gap-0.5 border-l border-border pl-3">
                    {SYSTEM_NAV_ITEMS.map(({ href, label, icon: SubIcon }) => {
                      const isSubActive =
                        href === "/sistema"
                          ? pathname === href
                          : pathname === href || (pathname?.startsWith(`${href}/`) ?? false);
                      return (
                        <li key={href}>
                          <Link
                            href={href}
                            onClick={() => onNavigate?.()}
                            aria-current={isSubActive ? "page" : undefined}
                            className={cn(
                              "group relative flex h-10 items-center gap-2 overflow-clip rounded-md px-2.5 text-label font-medium whitespace-nowrap text-foreground-secondary transition-[background-color,color] duration-150 ease-[var(--ease-out)] outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-2 focus-visible:outline-transparent motion-reduce:transition-none lg:h-8 pointer-coarse:h-11",
                              isSubActive
                                ? "font-semibold text-foreground"
                                : "hover:bg-primary-subtle/70 hover:text-foreground",
                            )}
                          >
                            {isSubActive ? (
                              <m.span
                                aria-hidden="true"
                                layoutId="nav-active-pill"
                                transition={MOTION_SPRING}
                                className="pointer-events-none absolute inset-0 rounded-md bg-primary-subtle ring-1 ring-border ring-inset"
                              />
                            ) : null}
                            <SubIcon
                              aria-hidden="true"
                              strokeWidth={1.75}
                              className={cn(
                                "relative z-10 size-3.5 shrink-0 text-muted-subtle group-hover:text-foreground",
                                isSubActive && "text-foreground",
                              )}
                            />
                            <span className="relative z-10 truncate">{label}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            )}
          </div>
        )}
      </div>
    </LayoutGroup>
  );

  return list;
}

/** Só aceita o que pertence ao próprio item do menu; qualquer outra coisa volta ao link padrão. */
function savedHref(saved: string | undefined, href: Route): Route {
  return saved !== undefined && (saved === href || saved.startsWith(`${href}/`) || saved.startsWith(`${href}?`))
    ? (saved as Route)
    : href;
}
