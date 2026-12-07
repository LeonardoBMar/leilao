import {
  Activity,
  Calculator,
  Car,
  CircleHelp,
  Clock,
  Compass,
  Eye,
  FilePen,
  type LucideIcon,
  Plus,
  Scale,
} from "lucide-react";
import type { Route } from "next";

import type { StoredRecent } from "./command-palette-recents";
import { matchesCommandQuery, normalizeCommandText } from "./command-palette-search";
import type { QuickJumpItem } from "./command-palette-store";
import { FOLLOWED_ACTIVE_HREF, isAdminOnlyPath, NAV_ITEMS, PREFERENCES_NAV_ITEM, SYSTEM_NAV_ITEMS } from "./nav-config";

export type CommandGroup = "Recentes" | "Navegação" | "Mercado" | "Ações" | "Sistema" | "Acompanhando" | "Buscar";

export type CommandAction = "open-guide";

export type CommandDestination = {
  href?: Route;
  action?: CommandAction;
  id: string;
  label: string;
  meta?: string;
  group: CommandGroup;
  keywords: string;
  icon: LucideIcon;
};

export type CommandGroupBucket = {
  group: CommandGroup;
  entries: { item: CommandDestination; index: number }[];
};

const NAV_ICON_BY_HREF = new Map<Route, LucideIcon>(
  [...NAV_ITEMS, ...SYSTEM_NAV_ITEMS, PREFERENCES_NAV_ITEM].map((item) => [item.href, item.icon]),
);

function navIcon(href: Route, fallback: LucideIcon): LucideIcon {
  return NAV_ICON_BY_HREF.get(href) ?? fallback;
}

export const STATIC_DESTINATIONS: readonly CommandDestination[] = [
  {
    id: "/dashboard",
    href: "/dashboard",
    label: "Início",
    group: "Navegação",
    keywords: "dashboard home resumo",
    icon: navIcon("/dashboard", Activity),
  },
  {
    id: "/leiloes",
    href: "/leiloes",
    label: "Leilões do catálogo",
    group: "Navegação",
    keywords: "catalogo eventos",
    icon: navIcon("/leiloes", Car),
  },
  {
    id: "/leiloes/veiculos",
    href: "/leiloes/veiculos",
    label: "Todos os veículos",
    group: "Navegação",
    keywords: "anuncios carros motos buscar",
    icon: Car,
  },
  {
    id: "/minhas-analises",
    href: "/minhas-analises",
    label: "Minhas análises",
    group: "Navegação",
    keywords: "lotes salvos limites",
    icon: navIcon("/minhas-analises", Calculator),
  },
  {
    id: "/monitores",
    href: "/monitores",
    label: "Monitores",
    group: "Navegação",
    keywords: "buscas salvas radar",
    icon: navIcon("/monitores", Activity),
  },
  {
    id: "/alertas",
    href: "/alertas",
    label: "Alertas",
    group: "Navegação",
    keywords: "notificacoes novos",
    icon: navIcon("/alertas", Activity),
  },
  {
    id: "/mercado",
    href: "/mercado",
    label: "Mercado — Avaliar modelo",
    group: "Navegação",
    keywords: "fipe faixa arremate preco provavel mercado",
    icon: navIcon("/mercado", Compass),
  },
  {
    id: "/mercado/panorama",
    href: "/mercado/panorama",
    label: "Mercado — Panorama",
    group: "Mercado",
    keywords: "mapa brasil ranking estados",
    icon: Compass,
  },
  {
    id: "/mercado/calibracao",
    href: "/mercado/calibracao",
    label: "Mercado — Calibração",
    group: "Mercado",
    keywords: "backtest acertos historico",
    icon: Scale,
  },
  {
    id: "action:followed",
    href: FOLLOWED_ACTIVE_HREF,
    label: "Lotes acompanhados ativos",
    group: "Ações",
    keywords: "acompanhando seguidos favoritos",
    icon: Eye,
  },
  {
    id: "action:drafts",
    href: "/minhas-analises?analise=rascunho" as Route,
    label: "Rascunhos de análise em aberto",
    group: "Ações",
    keywords: "rascunho pendentes fixar",
    icon: FilePen,
  },
  {
    id: "/minhas-analises/leiloes/novo",
    href: "/minhas-analises/leiloes/novo",
    label: "Cadastrar leilão manual",
    group: "Ações",
    keywords: "novo criar adicionar",
    icon: Plus,
  },
  {
    id: "action:guide",
    action: "open-guide",
    label: "Guia rápido e atalhos",
    group: "Ações",
    keywords: "ajuda guia atalhos glossario como ler preco provavel limite calibracao",
    icon: CircleHelp,
  },
  {
    id: "/sistema",
    href: "/sistema",
    label: "Sistema — Saúde da coleta",
    group: "Sistema",
    keywords: "coletor fontes erros pausar status",
    icon: navIcon("/sistema", Activity),
  },
  {
    id: "/sistema/fipe",
    href: "/sistema/fipe",
    label: "Sistema — Correções FIPE",
    group: "Sistema",
    keywords: "fipe casamento tabela manual",
    icon: navIcon("/sistema/fipe", Activity),
  },
  {
    id: PREFERENCES_NAV_ITEM.href,
    href: PREFERENCES_NAV_ITEM.href,
    label: PREFERENCES_NAV_ITEM.label,
    group: "Navegação",
    keywords: "preferencias configuracoes regiao cidade raio margem guincho premissas padrao",
    icon: PREFERENCES_NAV_ITEM.icon,
  },
];

export function findStaticDestination(pathname: string): CommandDestination | null {
  return STATIC_DESTINATIONS.find((entry) => entry.href === pathname) ?? null;
}

export function buildCommandPaletteItems(input: {
  query: string;
  isAdmin: boolean;
  recents: readonly StoredRecent[];
  quickItems: readonly QuickJumpItem[];
}): {
  trimmedQuery: string;
  items: readonly CommandDestination[];
  groupedItems: readonly CommandGroupBucket[];
} {
  const { query, isAdmin, recents, quickItems } = input;
  const visibleDestinations = isAdmin
    ? STATIC_DESTINATIONS
    : STATIC_DESTINATIONS.filter((item) => !item.href || !isAdminOnlyPath(item.href));

  const trimmedQuery = query.trim();
  const normalized = normalizeCommandText(trimmedQuery);

  const recentDestinations: readonly CommandDestination[] = !normalized
    ? recents
        .filter((item) => isAdmin || !isAdminOnlyPath(item.href))
        .map((item) => ({
          id: `recent:${item.href}`,
          href: item.href as Route,
          label: item.label,
          meta: item.meta,
          group: "Recentes",
          keywords: "",
          icon: Clock,
        }))
    : [];
  const recentHrefs = new Set(recentDestinations.map((item) => item.href).filter(Boolean));

  // Sem consulta digitada, exibe destinos principais (incluindo Preferências) e ações (sub-rotas entram ao digitar).
  const defaultDestinations = visibleDestinations.filter(
    (item) => (item.group === "Navegação" || item.group === "Ações") && (!item.href || !recentHrefs.has(item.href)),
  );
  const filteredDestinations = normalized
    ? visibleDestinations.filter((item) => matchesCommandQuery([item.label, item.keywords, item.group], normalized))
    : defaultDestinations;

  const followedDestinations: readonly CommandDestination[] = quickItems.map((item) => ({
    id: `followed:${item.href}`,
    href: item.href,
    label: item.label,
    meta: item.meta,
    group: "Acompanhando",
    keywords: item.keywords ?? "",
    icon: Eye,
  }));
  const filteredFollowed = normalized
    ? followedDestinations.filter((item) =>
        matchesCommandQuery([item.label, item.meta, item.keywords, item.group], normalized),
      )
    : followedDestinations.filter((item) => !item.href || !recentHrefs.has(item.href)).slice(0, 4);

  const searchActions: readonly CommandDestination[] =
    normalized.length >= 2
      ? [
          {
            id: `search:catalog:${trimmedQuery}`,
            href: `/leiloes/veiculos?busca=${encodeURIComponent(trimmedQuery)}` as Route,
            label: `Buscar “${trimmedQuery}” nos veículos do catálogo`,
            group: "Buscar",
            keywords: "",
            icon: Car,
          },
          {
            id: `search:analyses:${trimmedQuery}`,
            href: `/minhas-analises?busca=${encodeURIComponent(trimmedQuery)}` as Route,
            label: `Buscar “${trimmedQuery}” em Minhas análises`,
            group: "Buscar",
            keywords: "",
            icon: Calculator,
          },
        ]
      : [];

  const items = [...recentDestinations, ...filteredFollowed, ...filteredDestinations, ...searchActions];
  const groupedItems: CommandGroupBucket[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!item) continue;
    const existing = groupedItems.find((entry) => entry.group === item.group);
    if (existing) {
      existing.entries.push({ item, index });
    } else {
      groupedItems.push({ group: item.group, entries: [{ item, index }] });
    }
  }

  return { trimmedQuery, items, groupedItems };
}
