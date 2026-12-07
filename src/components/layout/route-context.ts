import { type LucideIcon, Settings } from "lucide-react";
import type { Route } from "next";

import type { QuickJumpItem } from "./command-palette-store";
import { NAV_ITEMS, PREFERENCES_NAV_ITEM } from "./nav-config";

export type RouteContext = {
  section: string;
  sectionHref: Route;
  icon: LucideIcon;
  detail: string | null;
  detailMono?: boolean;
};

export function resolveLotBreadcrumb(pathname: string, commandItems: readonly QuickJumpItem[]): string | null {
  const match = commandItems.find((entry) => pathname === entry.href || pathname.startsWith(`${entry.href}/`));
  if (!match?.meta) return null;
  const lotSegment = match.meta.split("·")[0]?.trim();
  return lotSegment ? lotSegment.toUpperCase() : null;
}

const EXACT_DETAILS: Readonly<Record<string, string | null>> = {
  "/dashboard": null,
  "/leiloes": "Catálogo",
  "/leiloes/veiculos": "Todos os veículos",
  "/minhas-analises": "Todos os lotes",
  "/minhas-analises/comparar": "Comparar lotes",
  "/minhas-analises/leiloes/novo": "Novo leilão",
  "/alertas": "Novos lotes",
  "/monitores": null,
  "/monitores/novo": "Novo monitor",
  "/mercado": "Avaliar",
  "/mercado/panorama": "Panorama",
  "/mercado/calibracao": "Calibração",
};

function resolveSectionDetail(
  pathname: string,
  commandItems: readonly QuickJumpItem[],
): { detail: string | null; detailMono: boolean } {
  if (pathname in EXACT_DETAILS) return { detail: EXACT_DETAILS[pathname] ?? null, detailMono: false };
  if (pathname.startsWith("/leiloes/")) return { detail: "Leilão do catálogo", detailMono: false };
  if (pathname.includes("/lotes/novo")) return { detail: "Novo lote", detailMono: false };
  if (pathname.endsWith("/editar")) return { detail: "Editar", detailMono: false };
  if (pathname.startsWith("/minhas-analises/leiloes/")) return { detail: "Leilão", detailMono: false };
  if (pathname.startsWith("/lotes/")) {
    const lotCode = resolveLotBreadcrumb(pathname, commandItems);
    return { detail: lotCode ?? "Ficha do lote", detailMono: lotCode !== null };
  }
  if (pathname.startsWith("/analise/")) return { detail: "Análise financeira", detailMono: false };
  if (pathname.startsWith("/monitores/")) return { detail: "Editar monitor", detailMono: false };
  return { detail: null, detailMono: false };
}

export function resolveRouteContext(
  pathname: string | null,
  commandItems: readonly QuickJumpItem[],
): RouteContext | null {
  if (!pathname) return null;
  if (pathname === "/sistema/preferencias" || pathname.startsWith("/sistema/preferencias/")) {
    return {
      section: PREFERENCES_NAV_ITEM.label,
      sectionHref: PREFERENCES_NAV_ITEM.href,
      icon: PREFERENCES_NAV_ITEM.icon,
      detail: null,
    };
  }
  if (pathname === "/sistema" || pathname.startsWith("/sistema/")) {
    return {
      section: "Sistema",
      sectionHref: "/sistema",
      icon: Settings,
      detail: pathname === "/sistema/fipe" ? "Correções FIPE" : "Coleta",
    };
  }
  const item = NAV_ITEMS.find((entry) =>
    [entry.href, ...(entry.sections ?? [])].some(
      (section) => pathname === section || pathname.startsWith(`${section}/`),
    ),
  );
  if (!item) return null;

  const { detail, detailMono } = resolveSectionDetail(pathname, commandItems);
  return { section: item.label, sectionHref: item.href, icon: item.icon, detail, detailMono };
}
