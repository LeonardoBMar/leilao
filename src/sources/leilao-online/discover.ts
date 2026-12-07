import { htmlToText as plain, uniqueNonEmpty as unique } from "../shared/extract";

export const LEILAO_ONLINE_BASE_URL = "https://www.leilaoonline.com.br";
export const LEILAO_ONLINE_NAME = "Leilão Online";

/** Leilões abertos da categoria "Automóveis" (carros, motos e caminhões). */
export const LEILAO_ONLINE_CATEGORY_URL = `${LEILAO_ONLINE_BASE_URL}/leilao/LeilaoPorCategoria/1/leilao-carros`;

/** Anúncio = lote, pelo id do site (`/lote/detalhe/{id}`), que não muda de leilão. */
export const leilaoOnlineListingUrl = (lotId: string) => `${LEILAO_ONLINE_BASE_URL}/lote/detalhe/${lotId}`;

/** Lista de lotes do leilão, 20 por página, opcionalmente só uma categoria do filtro do site. */
export function leilaoOnlineAuctionUrl(auctionId: string, page: number, categoryId: string | null = null): string {
  const filter = categoryId === null ? "" : `&categoria=${encodeURIComponent(categoryId)}`;
  return `${LEILAO_ONLINE_BASE_URL}/leilao/detalhe/${auctionId}/${page}?flow=1${filter}`;
}

/**
 * Ids dos leilões listados na página da categoria, na ordem do site, sem repetir. `null`: nenhum leilão e sem o aviso
 * de categoria vazia do site, ou seja, a página mudou; nunca "nenhum leilão aberto" sem conferir.
 */
export function parseLeilaoOnlineCategory(html: string): string[] | null {
  const ids = unique([...html.matchAll(/\/leilao\/detalhe\/(\d+)/g)].map(([, id]) => id ?? ""));
  if (ids.length > 0) return ids;
  return /N(?:ã|&atilde;)o existem leil(?:õ|&otilde;)es em andamento/i.test(html) ? [] : null;
}

export type LeilaoOnlineAuctionPage = {
  lotIds: string[];
  /** Maior página citada na paginação (a página além da última repete a última, então o limite vem daqui). */
  lastPage: number;
  /** Opções do filtro "Categoria" do leilão: id do site e nome ("Carros", "Caminhões", "Diversos"). */
  categories: { id: string; name: string }[];
};

/**
 * Página da lista de lotes de um leilão. `null`: não é a página deste leilão (o site redireciona o leilão inexistente
 * para a lista geral).
 */
export function parseLeilaoOnlineAuctionPage(html: string, auctionId: string): LeilaoOnlineAuctionPage | null {
  if (!new RegExp(`id="leilaoId" value="${auctionId}"`).test(html)) return null;
  const lotsAt = html.indexOf('id="lotes"');
  const lots = lotsAt < 0 ? "" : html.slice(lotsAt);
  const pages = [...html.matchAll(new RegExp(`/leilao/detalhe/${auctionId}/(\\d+)`, "g"))].map(([, n]) => Number(n));
  const select = /<select name="categoria"[\s\S]*?<\/select>/.exec(html)?.[0] ?? "";
  return {
    lotIds: unique([...lots.matchAll(/\/lote\/detalhe\/(\d+)/g)].map(([, id]) => id ?? "")),
    lastPage: Math.max(1, ...pages),
    categories: [...select.matchAll(/<option value="(\d+)">([^<]*)</g)].map(([, id, name]) => ({
      id: id ?? "",
      name: plain(name ?? ""),
    })),
  };
}
