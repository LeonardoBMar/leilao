import type { Discovery, SourceAdapter, SourceHttp } from "../types";
import {
  ASTAVERO_MAX_PAGES,
  ASTAVERO_PAGE_SIZE,
  ASTAVERO_SITE_KEYS,
  astaveroListUrl,
  astaveroLotApiUrl,
  type AstaveroSite,
  buildDetranScListing,
  DETRAN_SC_BASE_URL,
  DETRAN_SC_NAME,
  detranScDetailsFromRaw,
  detranScExternalId,
  detranScListingUrl,
  type DetranScLotRef,
  detranScLotUrl,
  parseAstaveroList,
  parseAstaveroLot,
  parseDetranScExternalId,
} from "./parse";

/**
 * Leilões do Detran-SC nos sites da plataforma Astavero (docs/PLANO-COLETA.md §2.10, D-57). O Detran-SC faz uns 17
 * leilões por ano, cada um com um leiloeiro do rodízio; quatro deles usam a Astavero (Maxter, Krobel, Deltta,
 * Damiani). A descoberta pagina a lista de lotes abertos de cada site (`limite` + `page`, em geral uma requisição por
 * site) e fica com os do Detran; o lote vem da consulta interna do site, que depois do pregão mantém a situação e os
 * lances (o maior é o preço final). Lances trazem nome, CPF e IP de quem deu o lance: o adaptador lê só o valor.
 */
export const detranScSource: SourceAdapter = {
  id: "detran-sc",
  name: DETRAN_SC_NAME,
  baseUrl: DETRAN_SC_BASE_URL,
  listingUrl: detranScListingUrl,
  discover,
  async fetchListing(http, externalId, now) {
    const ref = parseDetranScExternalId(externalId);
    if (!ref) return { ok: false, gone: false, error: `id fora do formato site-leilão-lote (${externalId})` };
    const response = await http.post(astaveroLotApiUrl(ref.site), { id: ref.lotId });
    if (!response.ok)
      return { ok: false, gone: response.status === 404 || response.status === 410, error: response.error };
    const parsed = parseAstaveroLot(response.text, ref);
    if (!parsed.ok) return { ok: false, gone: false, error: parsed.error };
    if (parsed.value === null) return { ok: false, gone: true, error: "lote desconhecido pelo site" };
    return { ok: true, value: buildDetranScListing(parsed.value, now) };
  },
  detailsFromRaw: detranScDetailsFromRaw,
};

async function discover(http: SourceHttp): Promise<Discovery> {
  const discovery: Discovery = { listings: [], complete: true, errors: [] };
  for (const site of ASTAVERO_SITE_KEYS) {
    const outcome = await discoverSite(http, site);
    if (outcome.error) {
      discovery.complete = false;
      discovery.errors.push(outcome.error);
    }
    for (const ref of outcome.lots) {
      discovery.listings.push({ externalId: detranScExternalId(ref), url: detranScLotUrl(ref), lastModified: null });
    }
  }
  return discovery;
}

type ListError = { url: string; error: string };

/**
 * Lê todas as páginas de lotes abertos de um site Astavero pedindo `limite` e `page` explícitos.
 * Sites com poucos lotes fecham em 1 requisição; sites maiores paginam até `pag.pages`.
 */
async function discoverSite(
  http: SourceHttp,
  site: AstaveroSite,
): Promise<{ lots: DetranScLotRef[]; error: ListError | null }> {
  const url = astaveroListUrl(site);
  const seen = new Set<string>();
  const lots: DetranScLotRef[] = [];
  let read = 0;

  for (let page = 1; page <= ASTAVERO_MAX_PAGES; page++) {
    const response = await http.post(url, { limite: String(ASTAVERO_PAGE_SIZE), page: String(page) });
    if (!response.ok) return { lots, error: { url, error: response.error } };
    const parsed = parseAstaveroList(response.text, site);
    if (!parsed.ok) return { lots, error: { url, error: `lista de lotes: ${parsed.error}` } };

    const { totalItems, totalCount, pages, page: returnedPage } = parsed.value;
    if (page > 1 && returnedPage !== null && returnedPage < page) {
      return {
        lots,
        error: { url, error: `paginação ignorada pelo site (página ${page} devolveu ${returnedPage})` },
      };
    }

    for (const ref of parsed.value.lots) {
      const id = detranScExternalId(ref);
      if (seen.has(id)) continue;
      seen.add(id);
      lots.push(ref);
    }
    read += totalItems;

    if (totalItems === 0) {
      if (read === 0 && totalCount !== null && totalCount > 0) {
        return { lots, error: { url, error: `lista de lotes cortada (0 de ${totalCount})` } };
      }
      return { lots, error: null };
    }

    if (pages !== null) {
      if (page >= pages) return { lots, error: null };
      continue;
    }

    // Sem `pag.pages` (site não paginou): só é completa se vieram todos os lotes anunciados.
    if (totalCount === null || read >= totalCount) return { lots, error: null };
    return { lots, error: { url, error: `lista de lotes cortada (${read} de ${totalCount})` } };
  }

  return {
    lots,
    error: { url, error: `mais de ${ASTAVERO_MAX_PAGES} páginas de lotes abertos` },
  };
}
