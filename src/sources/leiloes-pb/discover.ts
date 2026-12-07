import { normalizePlaceName } from "@/domain/listings/place";

import { htmlToText as plain, uniqueNonEmpty as unique } from "../shared/extract";

export const LEILOES_PB_BASE_URL = "https://www.leiloespb.com.br";
export const LEILOES_PB_NAME = "Leilões PB";

/** Página inicial: lista os eventos (leilões) com lotes abertos. */
export const LEILOES_PB_HOME_URL = `${LEILOES_PB_BASE_URL}/`;

/** Configuração de um site da plataforma Suporte Leilões (ex.: Leilões PB, Leilão Brasil; D-67, D-99). */
export type SuporteLeiloesSiteConfig = {
  baseUrl: string;
  /** Pasta do site no servidor de arquivos da plataforma (ex.: `"leiloespbcombr"`). */
  photoFolder: string;
};

export const LEILOES_PB_CONFIG: SuporteLeiloesSiteConfig = {
  baseUrl: LEILOES_PB_BASE_URL,
  photoFolder: "leiloespbcombr",
};

/** Monta URL canônica do lote num site Suporte Leilões. */
export const suporteLeiloesListingUrl = (baseUrl: string, lotId: string) =>
  `${baseUrl}/eventos/leilao/leilao/lote/${lotId}/lote`;

/** Monta URL da página de lotes do evento num site Suporte Leilões. */
export const suporteLeiloesAuctionUrl = (baseUrl: string, auctionId: string, page: number) =>
  `${baseUrl}/eventos/leilao/${auctionId}/leilao?page=${page}`;

/**
 * Anúncio = lote, pelo id do site. O endereço do site é `/eventos/leilao/{slug do leilão}/lote/{id}/{slug do lote}`,
 * mas os dois slugs podem ser qualquer texto: a página só depende do id.
 */
export const leiloesPbListingUrl = (lotId: string) => suporteLeiloesListingUrl(LEILOES_PB_BASE_URL, lotId);

/** Página `page` da lista de lotes do evento (48 por página); o slug do evento também pode ser qualquer texto. */
export const leiloesPbAuctionUrl = (auctionId: string, page: number) =>
  suporteLeiloesAuctionUrl(LEILOES_PB_BASE_URL, auctionId, page);

/**
 * Subcategorias de veículo dos cartões do evento, vistas nos eventos de 09-10/2026. "Outros" (do menu "Veículos") fica
 * de fora: o único lote visto era uma retroescavadeira de leilão judicial.
 */
const VEHICLE_SUBCATEGORIES = new Set(["CARROS", "UTILITARIO", "MOTOS", "PESADOS", "PICKUP"]);

/**
 * Ids dos eventos listados na página inicial, na ordem do site, sem repetir. `null`: a página não tem a seção de
 * eventos (o site mudou), nunca "nenhum evento" sem conferir.
 */
export function parseLeiloesPbHome(html: string): string[] | null {
  if (!/<section[^>]*id="eventos"/.test(html)) return null;
  return unique([...html.matchAll(/href="\/eventos\/leilao\/(\d+)\//g)].map(([, id]) => id ?? ""));
}

export type LeiloesPbAuctionPage = {
  /** Lotes de veículo da página (pela subcategoria do cartão); imóveis e bens diversos ficam de fora. */
  lotIds: string[];
  /** Maior página citada na paginação. */
  lastPage: number;
};

/** Página da lista de lotes de um evento. `null`: não é a página deste evento. */
export function parseLeiloesPbAuctionPage(html: string, auctionId: string): LeiloesPbAuctionPage | null {
  if (!html.includes(`#/auditorio/${auctionId}"`)) return null;
  const lotIds: string[] = [];
  for (const card of html.split('<article class="lote-main').slice(1)) {
    const lotId = /\/lote\/(\d+)\//.exec(card)?.[1];
    const subcategory = normalizePlaceName(plain(/<h3>([^<]*)<\/h3>/.exec(card)?.[1] ?? ""));
    if (lotId && VEHICLE_SUBCATEGORIES.has(subcategory)) lotIds.push(lotId);
  }
  const pages = [...html.matchAll(/href="\?page=(\d+)"/g)].map(([, page]) => Number(page));
  return { lotIds: unique(lotIds), lastPage: Math.max(1, ...pages) };
}
