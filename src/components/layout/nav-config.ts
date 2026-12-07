import {
  Activity,
  BellRing,
  Calculator,
  ChartColumn,
  Database,
  Gavel,
  House,
  type LucideIcon,
  Radar,
  SlidersHorizontal,
} from "lucide-react";
import type { Route } from "next";
import type { ReactNode } from "react";

/** `sections`: outras rotas que pertencem ao item (a ficha do lote e a análise ficam em "Minhas análises"). */
export type NavItem = { href: Route; label: string; icon: LucideIcon; sections?: readonly string[] };

/** Conteúdo ao lado do item, renderizado no servidor (ex.: contador de alertas não lidos, DESIGN.md §9). */
export type NavBadges = Partial<Record<Route, ReactNode>>;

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

export const PREFERENCES_NAV_ITEM: NavItem = {
  href: "/sistema/preferencias",
  label: "Preferências",
  icon: SlidersHorizontal,
};

export const FOLLOWED_ACTIVE_HREF = "/minhas-analises?acompanhados=1&resultado=sem" as Route;

export function isAdminOnlyPath(href: string): boolean {
  return (
    href === "/sistema" ||
    (href.startsWith("/sistema/") && href !== "/sistema/preferencias" && !href.startsWith("/sistema/preferencias/"))
  );
}
