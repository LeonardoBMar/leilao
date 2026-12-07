import { normalizeNotes } from "@/domain/listings/condition";
import { stateCode } from "@/domain/listings/place";

import { htmlToText as plain, parseJson, uniqueNonEmpty as unique } from "../shared/extract";
import { lanceCertoHomeSchema } from "./schema";

export const LANCE_CERTO_BASE_URL = "https://www.lancecertoleiloes.com.br";
export const LANCE_CERTO_NAME = "Lance Certo Leilões";

/** Leilões abertos e futuros, em páginas (o JSON que a página inicial usa). */
export const lanceCertoHomeUrl = (page: number) => `${LANCE_CERTO_BASE_URL}/ajaxhomeLanceCerto/${page}/0/0/0/0/`;

/** Lotes de um leilão, 32 por página. */
export const lanceCertoAuctionUrl = (edital: string, page = 1) =>
  page <= 1 ? `${LANCE_CERTO_BASE_URL}/leilao/${edital}` : `${LANCE_CERTO_BASE_URL}/leilao/${edital}?pag=${page}`;

/**
 * Anúncio = lote, pelo edital e o id do lote ("271026PRFVE/946083"): a página do lote só abre com o edital certo na
 * URL.
 */
export const lanceCertoExternalId = (edital: string, lotId: string) => `${edital}/${lotId}`;

export function splitLanceCertoExternalId(externalId: string): { edital: string; lotId: string } | null {
  const match = /^([A-Za-z0-9-]+)\/(\d+)$/.exec(externalId);
  return match?.[1] && match[2] ? { edital: match[1], lotId: match[2] } : null;
}

export function lanceCertoListingUrl(externalId: string): string {
  const id = splitLanceCertoExternalId(externalId);
  return id
    ? `${LANCE_CERTO_BASE_URL}/leilao/${id.edital}/lote/${id.lotId}`
    : `${LANCE_CERTO_BASE_URL}/leilao/${externalId}`;
}

/**
 * Editais da página da lista e o total de páginas. Leilão "Em loteamento" ainda não tem lotes e fica de fora.
 * `null`: a resposta não é a lista (o site mudou).
 */
export function parseLanceCertoHome(text: string): { editais: string[]; pages: number } | null {
  const json = parseJson(text);
  const parsed = lanceCertoHomeSchema.safeParse(json);
  if (!parsed.success) return null;
  const editais = parsed.data.Leilao.filter((auction) => !/loteamento/i.test(auction.Lotes ?? "")).map(
    (auction) => auction.Edital,
  );
  return {
    editais: unique(editais.filter((edital) => /^[A-Za-z0-9-]+$/.test(edital))),
    pages: parsed.data.Home.LeilaoPaginas,
  };
}

export type LanceCertoCard = { lotId: string; category: string; description: string };

/**
 * Página de um leilão: os cartões dos lotes (categoria e começo da descrição), a última página e a UF do leilão.
 * `null`: não é a página de um leilão (o site mudou).
 */
export function parseLanceCertoAuctionPage(
  html: string,
  edital: string,
): { cards: LanceCertoCard[]; lastPage: number; state: string | null } | null {
  if (!html.includes("ContentPlaceHolder1_lblLeilaoLocal")) return null;
  const escaped = edital.replace(/[-]/g, "\\-");
  // A página traz também cartões de exemplo do tema (edital "TESTEVIP"): só os do próprio leilão contam.
  const cardPattern = new RegExp(
    `<a href="https://www\\.lancecertoleiloes\\.com\\.br/leilao/${escaped}/lote/(\\d+)">([\\s\\S]*?)</a>`,
    "gi",
  );
  const cards = new Map<string, LanceCertoCard>();
  for (const [, lotId = "", card = ""] of html.matchAll(cardPattern)) {
    if (cards.has(lotId)) continue;
    cards.set(lotId, {
      lotId,
      category: plain(/<strong>([\s\S]*?)<\/strong>/.exec(card)?.[1] ?? ""),
      description: plain(/class="lote-descricao[^"]*">([\s\S]*?)<\/div>/.exec(card)?.[1] ?? ""),
    });
  }
  const pages = [...html.matchAll(new RegExp(`/leilao/${escaped}\\?pag=(\\d+)`, "gi"))].map(([, page]) => Number(page));
  return { cards: [...cards.values()], lastPage: Math.max(1, ...pages), state: auctionStateOf(html) };
}

/**
 * UF do leilão pelo texto da página dele: "DETRAN/RN", "SPRF PE", "Caicó/RN", "(PERNAMBUCO)". A mais citada vale; empate
 * ou nenhuma, `null` (nunca adivinhada).
 */
export function auctionStateOf(html: string): string | null {
  const start = html.indexOf("ContentPlaceHolder1_lblLeilaoLocal");
  const end = html.indexOf("Por p&#225;gina", start);
  if (start < 0) return null;
  const text = normalizeNotes(
    plain(html.slice(start, end < 0 ? undefined : end).replace(/<style[\s\S]*?<\/style>/gi, " ")),
  );
  const counts = new Map<string, number>();
  const count = (state: string | null) => {
    if (state) counts.set(state, (counts.get(state) ?? 0) + 1);
  };
  for (const [, code = ""] of text.matchAll(/(?:\/|\bDETRAN\s*[-/]?\s*|\bS?PRF\s*[-/]?\s*|\s-\s)([A-Z]{2})\b/g)) {
    count(stateCode(code));
  }
  for (const [, name = ""] of text.matchAll(/\(([A-Z ]{4,})\)/g)) count(stateCode(name));
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const [first, second] = ranked;
  if (!first || (second && second[1] === first[1])) return null;
  return first[0];
}
