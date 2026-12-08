import { normalizePlaceName } from "@/domain/listings/place";
import type { ListingCategory } from "@/domain/listings/types";

import { FREITAS_IMAGE_ORIGIN } from "../image-origins";
import { filterOriginUrls } from "../shared/coerce";
import { decodeHtmlEntities, htmlToText as plain, parseJson } from "../shared/extract";
import { redactVehicleIds } from "../shared/redact";
import { type FreitasCard, type FreitasCondition, freitasTypeItemSchema } from "./schema";

export const FREITAS_BASE_URL = "https://www.freitasleiloeiro.com.br";
export const FREITAS_NAME = "Freitas Leiloeiro";

/** Agenda: leilões abertos ou em loteamento, de todos os tipos (imóveis, materiais, veículos). */
export const FREITAS_AGENDA_URL = `${FREITAS_BASE_URL}/Leiloes/ListarLeiloes`;
/** Lotes por pedido na lista do leilão (o site usa 12; aceita mais). */
export const FREITAS_PAGE_SIZE = 100;
const PHOTO_PREFIX = `${FREITAS_IMAGE_ORIGIN}/`;

/** Anúncio = lote de um leilão: `{leilaoId}-{loteNumero}` (ex.: "8082-2"). */
export const freitasExternalId = (auctionId: string, lotNumber: number) => `${auctionId}-${lotNumber}`;

export function parseFreitasExternalId(externalId: string): { auctionId: string; lotNumber: number } | null {
  const match = /^(\d+)-(\d+)$/.exec(externalId);
  return match?.[1] && match[2] ? { auctionId: match[1], lotNumber: Number(match[2]) } : null;
}

export function freitasListingUrl(externalId: string): string {
  const id = parseFreitasExternalId(externalId);
  return id
    ? `${FREITAS_BASE_URL}/Leiloes/LoteDetalhes?leilaoId=${id.auctionId}&loteNumero=${id.lotNumber}`
    : `${FREITAS_BASE_URL}/Leiloes/LoteDetalhes?${externalId}`;
}

/**
 * Filtros da lista de lotes do site (`/Leiloes/ListarLotes`), todos dentro da categoria 1 (veículos). A condição
 * (monta, sucata), o pátio e o tipo do lote só aparecem como filtro: o cartão não diz, e a página do lote sai do ar
 * depois da venda. Por isso a lista é lida também filtrada, e cada lote recebe o que o filtro diz dele.
 */
export type FreitasFilter =
  | { kind: "all" }
  | { kind: "condition"; value: FreitasCondition }
  | { kind: "yard"; value: number }
  | { kind: "type"; value: number };

export function freitasListUrl(auctionId: string, filter: FreitasFilter, page: number): string {
  const params = new URLSearchParams({
    LeilaoId: auctionId,
    Nome: "",
    Lote: "",
    Categoria: "1",
    TipoLoteId: filter.kind === "type" ? String(filter.value) : "0",
    FaixaValor: "0",
    Condicao: filter.kind === "condition" ? filter.value : "",
    PatioId: filter.kind === "yard" ? String(filter.value) : "0",
    AnoModeloMin: "0",
    AnoModeloMax: "0",
    ArCondicionado: "false",
    DirecaoAssistida: "false",
    Tag: "",
    Estado: "",
    Cidade: "",
    ClienteSclId: "0",
    PageNumber: String(page),
    TopRows: String(FREITAS_PAGE_SIZE),
  });
  return `${FREITAS_BASE_URL}/Leiloes/ListarLotes?${params.toString()}`;
}

export const freitasTypesUrl = (auctionId: string) =>
  `${FREITAS_BASE_URL}/Leiloes/PesquisarLotesTipos?categoria=1&leilaoId=${auctionId}`;

export const freitasPhotosUrl = (auctionId: string, lotNumber: number) =>
  `${FREITAS_BASE_URL}/Leiloes/ListarFotosLote?leilaoId=${auctionId}&loteNumero=${lotNumber}`;

/**
 * Pátios do filtro "Visitação/Retirada" (ids do site) e a cidade de cada um, conferida no endereço de retirada das
 * páginas de lote em 01/10/2026. Pátio novo fica sem local (nunca adivinhado) até entrar aqui.
 */
export const FREITAS_YARDS: Record<number, { name: string; city: string; state: string }> = {
  1: { name: "Pátio Utinga", city: "Santo André", state: "SP" },
  2: { name: "Pátio Santo André", city: "Santo André", state: "SP" },
  3: { name: "Pátio Santa Bárbara", city: "Santa Bárbara d'Oeste", state: "SP" },
};

/** Tipos de lote do site (`PesquisarLotesTipos`, nome normalizado) → vocabulário comum (D-37). */
const CATEGORY_BY_TYPE: Record<string, ListingCategory> = {
  "VEICULOS DE PASSEIO": "Carros",
  CARROS: "Carros",
  MOTOS: "Motos",
  "VEICULOS PESADOS": "Pesados",
  CAMINHOES: "Pesados",
  UTILITARIOS: "Utilitarios",
  "VEICULOS UTILITARIOS": "Utilitarios",
};

/** Leilão da agenda com o que ela diz dele. */
export type FreitasAuction = { auctionId: string; local: string; title: string };

/** Leilões da agenda. Só os de veículos interessam (`isVehicleAuction`). */
export function parseFreitasAgenda(html: string): FreitasAuction[] {
  const auctions: FreitasAuction[] = [];
  for (const block of html.split(/class="agenda-content\b/).slice(1)) {
    const auctionId = /leilaoId=(\d+)/i.exec(block)?.[1];
    const paragraphs = [...block.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map(([, text]) => plain(text ?? ""));
    // <p> data e hora, <p> local, <p> título.
    if (auctionId && !auctions.some((auction) => auction.auctionId === auctionId)) {
      auctions.push({ auctionId, local: paragraphs[1] ?? "", title: paragraphs[2] ?? "" });
    }
  }
  return auctions;
}

/** Confirma que a agenda vazia veio da página esperada do site (e não de erro/manutenção). */
export function isFreitasAgendaPage(html: string): boolean {
  return /agenda-listaLeiloes|Nenhum leil[ãa]o/i.test(decodeHtmlEntities(html));
}

/** Confirma que a página 1 sem cartões trouxe o aviso explícito de lista vazia do site. */
export function isFreitasEmptyList(html: string): boolean {
  return /Nenhum lote localizado/i.test(decodeHtmlEntities(html));
}

/** Leilão de pátio ou de veículos ("PÁTIO UTINGA · VEÍCULOS"); imóveis, materiais e judiciais ficam de fora. */
export function isVehicleAuction(auction: FreitasAuction): boolean {
  return /\bPATIO\b|\bVEICULOS?\b/.test(normalizePlaceName(`${auction.local} ${auction.title}`));
}

/** Cartões da lista de um leilão. Página sem cartões ("Nenhum lote localizado") devolve lista vazia. */
export function parseFreitasCards(html: string): FreitasCard[] {
  return html
    .split(/class="cardlote"/)
    .slice(1)
    .flatMap((block) => {
      const card = parseFreitasCard(block);
      return card ? [card] : [];
    });
}

function cardField(block: string, pattern: RegExp): string {
  return plain(pattern.exec(block)?.[1] ?? "");
}

function parseFreitasCard(block: string): FreitasCard | null {
  const lotNumber = Number(/loteNumero=(\d+)/.exec(block)?.[1]);
  if (!Number.isInteger(lotNumber) || lotNumber <= 0) return null;
  const date = /cardLote-data">\s*<span[^>]*>([^<]*)<\/span>\s*<span[^>]*>([^<]*)</.exec(block);
  const rawPhoto = /<img src="([^"]+)" class="cardLote-img"/.exec(block)?.[1];
  return {
    lotNumber,
    // Lote "em loteamento" vem sem o número no cartão.
    lotLabel: cardField(block, /cardLote-lote">([^<]*)</) || String(lotNumber).padStart(3, "0"),
    date: plain(date?.[1] ?? ""),
    time: plain(date?.[2] ?? ""),
    description: redactVehicleIds(cardField(block, /cardLote-descVeic">\s*<span>([^<]*)</)),
    valueText: cardField(block, /cardLote-vlr">([^<]*)</),
    valueLabel: cardField(block, /cardLote-lance">([^<]*)</),
    origin: cardField(block, /cardLote-details">\s*<span[^>]*>([^<]*)</),
    statusText: cardField(block, /cardLote-btn[^>]*>([^<]*)</),
    photo: rawPhoto?.startsWith(PHOTO_PREFIX) ? rawPhoto : null,
  };
}

/** Tipos de lote do leilão: id e nome. Resposta fora do formato vira lista vazia. */
export function parseFreitasTypes(json: string): { id: number; name: string }[] {
  const parsed = parseJson(json);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item: unknown) => {
    const parsedItem = freitasTypeItemSchema.safeParse(item);
    return parsedItem.success ? [{ id: parsedItem.data.subTipoId, name: parsedItem.data.nome }] : [];
  });
}

export function categoryOfType(name: string): ListingCategory | null {
  return CATEGORY_BY_TYPE[normalizePlaceName(name)] ?? null;
}

/** Fotos do lote (`ListarFotosLote`), na ordem do site, sem repetir. */
export function parseFreitasPhotos(html: string): string[] {
  const urls = [...html.matchAll(/href="([^"]+)"\s+data-toggle="lightbox"/g)].map(([, url = ""]) => url);
  return filterOriginUrls(urls, PHOTO_PREFIX);
}
