import type { Discovery, SourceAdapter, SourceHttp } from "../types";
import {
  LEILOES_PB_BASE_URL,
  LEILOES_PB_CONFIG,
  LEILOES_PB_NAME,
  parseLeiloesPbAuctionPage,
  parseLeiloesPbHome,
  suporteLeiloesAuctionUrl,
  suporteLeiloesListingUrl,
  type SuporteLeiloesSiteConfig,
} from "./discover";
import { buildLeiloesPbListing, leiloesPbDetailsFromRaw, parseLeiloesPbLotPage } from "./parse";

/** Teto de páginas por evento (48 lotes cada), contra uma paginação que não termina. */
const MAX_PAGES = 10;

export type SuporteLeiloesAdapterOptions = SuporteLeiloesSiteConfig & {
  id: string;
  name: string;
  supportsFinalPrice?: boolean;
};

/**
 * Fábrica de adaptadores para sites da plataforma Suporte Leilões (Leilões PB, Leilão Brasil; D-67, D-99).
 * HTML do servidor, sem anti-robô, com o estado do lote embutido em `var lote`.
 */
export function createSuporteLeiloesSource(options: SuporteLeiloesAdapterOptions): SourceAdapter {
  const homeUrl = `${options.baseUrl}/`;
  const listingUrl = (externalId: string) => suporteLeiloesListingUrl(options.baseUrl, externalId);
  const auctionUrl = (auctionId: string, page: number) => suporteLeiloesAuctionUrl(options.baseUrl, auctionId, page);

  async function readAuction(http: SourceHttp, auctionId: string): Promise<AuctionLots> {
    const lotIds = new Set<string>();
    let lastPage = 1;
    for (let page = 1; page <= Math.min(lastPage, MAX_PAGES); page++) {
      const url = auctionUrl(auctionId, page);
      const response = await http.get(url);
      if (!response.ok) return { ok: false, url, error: response.error };
      const parsed = parseLeiloesPbAuctionPage(response.text, auctionId);
      if (parsed === null) return { ok: false, url, error: "página do evento fora do formato" };
      lastPage = parsed.lastPage;
      for (const id of parsed.lotIds) lotIds.add(id);
    }
    if (lastPage > MAX_PAGES) {
      return {
        ok: false,
        url: auctionUrl(auctionId, 1),
        error: `evento com ${lastPage} páginas; lidas só ${MAX_PAGES}`,
      };
    }
    return { ok: true, value: [...lotIds] };
  }

  return {
    id: options.id,
    name: options.name,
    baseUrl: options.baseUrl,
    supportsFinalPrice: options.supportsFinalPrice ?? true,
    listingUrl,
    async discover(http: SourceHttp): Promise<Discovery> {
      const discovery: Discovery = { listings: [], complete: true, errors: [] };
      const home = await http.get(homeUrl);
      const auctionIds = home.ok ? parseLeiloesPbHome(home.text) : null;
      if (auctionIds === null) {
        discovery.errors.push({
          url: homeUrl,
          error: home.ok ? "página inicial sem a lista de eventos" : home.error,
        });
        return { ...discovery, complete: false };
      }
      for (const auctionId of auctionIds) {
        const lots = await readAuction(http, auctionId);
        if (!lots.ok) {
          discovery.complete = false;
          discovery.errors.push({ url: lots.url, error: lots.error });
          continue;
        }
        for (const lotId of lots.value) {
          discovery.listings.push({ externalId: lotId, url: listingUrl(lotId), lastModified: null });
        }
      }
      return discovery;
    },
    async fetchListing(http, externalId, now) {
      if (!/^\d+$/.test(externalId)) return { ok: false, gone: false, error: `id fora do formato (${externalId})` };

      const response = await http.get(listingUrl(externalId));
      if (!response.ok) {
        return { ok: false, gone: response.status === 404 || response.status === 410, error: response.error };
      }
      // Página de lote sem o que se espera: o site mudou. Falha comum, para a revisita continuar (nunca `gone`).
      const raw = parseLeiloesPbLotPage(response.text, options);
      if (raw === null) return { ok: false, gone: false, error: "página do lote fora do formato" };
      if (raw.lotId !== externalId) return { ok: false, gone: true, error: `página de outro lote (${raw.lotId})` };
      return { ok: true, value: buildLeiloesPbListing(raw, now, options) };
    },
    detailsFromRaw: leiloesPbDetailsFromRaw,
  };
}

/**
 * Leilões PB (leiloespb.com.br, plataforma Suporte Leilões): oitava fonte, a primeira do Nordeste
 * (docs/PLANO-COLETA.md §2.7, D-67). HTML do servidor, sem anti-robô.
 */
export const leiloesPbSource: SourceAdapter = createSuporteLeiloesSource({
  id: "leiloes-pb",
  name: LEILOES_PB_NAME,
  baseUrl: LEILOES_PB_BASE_URL,
  photoFolder: LEILOES_PB_CONFIG.photoFolder,
  supportsFinalPrice: true,
});

type AuctionLots = { ok: true; value: string[] } | { ok: false; url: string; error: string };
