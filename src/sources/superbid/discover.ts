import { err, ok, type Result } from "@/lib/result";

import { parseJson } from "../shared/extract";
import type { ParseError } from "../types";
import { superbidListedOfferSchema, superbidListSchema } from "./schema";

export const SUPERBID_NAME = "Superbid";
export const SUPERBID_BASE_URL = "https://exchange.superbid.net";
const API_URL = "https://offer-query.superbid.net/offers/";

/** Categorias de Carros & Motos na API: as cotas de consórcio, do mesmo tipo de produto, ficam em outra (11806). */
export const SUPERBID_CATEGORY_IDS = { cars: 10000, motorcycles: 10012 } as const;
/** Gerenciador da equipe técnica do site, que publica leilões de teste ("TESTE RFA", "[DEMO] Pós-leilão"). */
const TEST_MANAGER_ID = 114;

/** Página da descoberta. A API não pagina além de 10 mil resultados (20 páginas): cada categoria fica abaixo disso. */
export const SUPERBID_PAGE_SIZE = 500;
export const SUPERBID_MAX_PAGES = 20;

/** Parâmetros comuns a todas as consultas: portais do Brasil, fuso das datas em texto. */
function apiUrl(params: Record<string, string>): string {
  const query = new URLSearchParams({
    portalId: "[2,15]",
    locale: "pt_BR",
    timeZoneId: "America/Sao_Paulo",
    requestOrigin: "marketplace",
    ...params,
  });
  return `${API_URL}?${query.toString()}`;
}

/**
 * Lotes abertos (`statusId:1`) de leilão (`auction.modalityId:1`, sem tomada de preço) de uma categoria, do mais novo
 * para o mais antigo. `orderBy=id:desc` é a única ordenação que a API respeita; só o necessário vem (`fieldList`).
 */
export const superbidListUrl = (categoryId: number, page: number) =>
  apiUrl({
    filter: `product.productType.id:10;statusId:1;auction.modalityId:1;product.subCategory.category.id:${categoryId}`,
    fieldList: "id;endDateTime;manager",
    orderBy: "id:desc",
    pageNumber: String(page),
    pageSize: String(SUPERBID_PAGE_SIZE),
  });

/** Uma oferta pelo id, em qualquer situação (aberta ou encerrada). */
export const superbidOfferApiUrl = (offerId: string) => apiUrl({ filter: `id:${offerId}` });

export const superbidListingUrl = (externalId: string) => `${SUPERBID_BASE_URL}/oferta/${externalId}`;

export function parseSuperbidExternalId(externalId: string): string | null {
  return /^[1-9]\d{0,11}$/.test(externalId) ? externalId : null;
}

/**
 * Lotes encerrados (vendido, condicional, sem venda, retirado e os de desfecho desconhecido) de leilão de Carros e
 * Motos, do mais novo para o mais antigo: a carga avulsa dos últimos dias (`scripts/superbid-backfill.ts`).
 */
export const superbidClosedListUrl = (page: number) =>
  apiUrl({
    filter:
      "product.productType.id:10;statusId:[3,6,7,11,80];auction.modalityId:1;" +
      `product.subCategory.category.id:[${Object.values(SUPERBID_CATEGORY_IDS).join(",")}]`,
    fieldList: "id;endDateTime;manager",
    orderBy: "id:desc",
    pageNumber: String(page),
    pageSize: String(SUPERBID_PAGE_SIZE),
  });

/** Oferta de uma página de lista, com o fim em milissegundos (`null` se a API não informa). */
export type SuperbidListedOffer = { id: string; endsAt: number | null };

type ListPage = { offers: SuperbidListedOffer[]; total: number; count: number };

/** Ofertas de uma página de lista, sem as dos leilões de teste. */
function parseListPage(json: string): Result<ListPage, ParseError> {
  const list = superbidListSchema.safeParse(parseJson(json));
  if (!list.success) return err("missing_data");
  const offers: SuperbidListedOffer[] = [];
  for (const item of list.data.offers) {
    const offer = superbidListedOfferSchema.safeParse(item);
    if (!offer.success) return err("invalid_data");
    const { id, endDateTime, manager } = offer.data;
    if (manager?.id !== TEST_MANAGER_ID) offers.push({ id: String(id), endsAt: endDateTime ?? null });
  }
  return ok({ offers, total: list.data.total, count: list.data.offers.length });
}

/**
 * Ofertas de uma página da descoberta que ainda vão encerrar. A API mantém como abertos (`statusId:1`) lotes que já
 * passaram do fim, alguns há meses, e o site não os mostra; leilões de teste também ficam de fora.
 */
export function parseSuperbidList(json: string, now: Date): Result<ListPage, ParseError> {
  const page = parseListPage(json);
  if (!page.ok) return page;
  const offers = page.value.offers.filter((offer) => offer.endsAt === null || offer.endsAt > now.getTime());
  return ok({ ...page.value, offers });
}

/**
 * Ofertas de uma página de encerrados que terminaram desde `since`. `older` diz que a página inteira terminou antes:
 * a ordem é por id, não pelo fim, então a busca só para quando uma página toda fica fora da janela.
 */
export function parseSuperbidClosedList(
  json: string,
  since: Date,
): Result<{ ids: string[]; total: number; count: number; older: boolean }, ParseError> {
  const page = parseListPage(json);
  if (!page.ok) return page;
  const recent = (offer: SuperbidListedOffer) => offer.endsAt !== null && offer.endsAt >= since.getTime();
  const ids = page.value.offers.filter(recent).map((offer) => offer.id);
  return ok({ ids, total: page.value.total, count: page.value.count, older: ids.length === 0 });
}
