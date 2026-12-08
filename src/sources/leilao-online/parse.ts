import { cleanDescription, parseConditionNotes } from "@/domain/listings/condition";
import { normalizePlaceName, stateCode } from "@/domain/listings/place";
import type { ListingCategory, ListingInput, ListingStatus } from "@/domain/listings/types";
import { bps } from "@/domain/money";
import { formatDate } from "@/lib/format";

import { LEILAO_ONLINE_IMAGE_ORIGIN } from "../image-origins";
import { filterOriginUrls, hasKeyFromText, parsePositiveBRL } from "../shared/coerce";
import {
  decodeHtmlEntities,
  escapeRegExp,
  htmlToLines,
  htmlToText as plain,
  nonEmpty,
  parseBrasiliaDateTime,
} from "../shared/extract";
import { redactVehicleIds } from "../shared/redact";
import type { ListingDetails } from "../types";
import { leilaoOnlineListingUrl } from "./discover";
import { type LeilaoOnlineRaw, readLeilaoOnlineRaw } from "./schema";
import { NOTE_SEPARATOR, parseLeilaoOnlineTitle } from "./vehicle";

export {
  LEILAO_ONLINE_BASE_URL,
  LEILAO_ONLINE_CATEGORY_URL,
  LEILAO_ONLINE_NAME,
  type LeilaoOnlineAuctionPage,
  leilaoOnlineAuctionUrl,
  leilaoOnlineListingUrl,
  parseLeilaoOnlineAuctionPage,
  parseLeilaoOnlineCategory,
} from "./discover";
export { readLeilaoOnlineRaw } from "./schema";
export { type LeilaoOnlineVehicle, parseLeilaoOnlineTitle, splitBrandModel } from "./vehicle";

/**
 * Situação do lote (`#statusLote`), conferida em páginas reais em 09/10/2026: 1 "Aguardando", 3 "Vendido", 4 "Venda
 * condicional" (logo depois do pregão, à espera do comitente por até 5 dias úteis), 5 "Não vendido". O 2 não apareceu;
 * a própria tela trata tudo abaixo de 3 como aberto (mostra o contador). O resto não é adivinhado.
 */
const STATUS_BY_CODE: Record<number, ListingStatus> = {
  1: "open",
  2: "open",
  3: "sold",
  4: "conditional",
  5: "unsold",
};

/**
 * Categorias do filtro da lista do leilão (nome normalizado) → vocabulário comum (D-37). Vistas em 09/10/2026: Carros,
 * Motos, Caminhões e Diversos. "Diversos" e nomes novos ficam sem.
 */
const CATEGORY_BY_NAME: Record<string, ListingCategory> = {
  CARROS: "Carros",
  MOTOS: "Motos",
  CAMINHOES: "Pesados",
};

/** Comissão do leiloeiro: 5% sobre o arremate, pelos Termos de Uso do site (`/termos-de-uso`). */
const COMMISSION_BPS = 500;

/** O que a página do lote diz dele (o dado bruto sem a categoria, que vem da lista do leilão). */
export type LeilaoOnlineLotPage = Omit<LeilaoOnlineRaw, "category">;

/** A página é de um lote. O lote inexistente redireciona para a página inicial, que não tem o campo. */
export function isLeilaoOnlineLotPage(html: string): boolean {
  return /id="loteId" value="\d+"/.test(html);
}

/** Lê a página do lote. `null`: falta lote, leilão ou título (não é página de lote, ou o formato mudou). */
export function parseLeilaoOnlineLotPage(html: string): LeilaoOnlineLotPage | null {
  const lotId = /id="loteId" value="(\d+)"/.exec(html)?.[1];
  const auctionId = /id="leilaoId" value="(\d+)"/.exec(html)?.[1];
  const heading = /<h4 class="no-margin-top m-l-15">([^<]*)<\/h4>/.exec(html)?.[1];
  if (!lotId || !auctionId || heading === undefined) return null;

  return {
    lotId,
    auctionId,
    lotNumber: nonEmpty(plain(/<h1>\s*Lote\s+([^<]*)<\/h1>/.exec(html)?.[1] ?? "")),
    // Placa, chassi e Renavam saem já aqui (título e especificações): nem o `raw` os guarda (D-40).
    title: redactVehicleIds(plain(heading).replace(/^veja o v[ií]deo!+\s*/i, "")),
    specs: specsOf(html),
    ...lotStatusAndBidsOf(html),
    auctionAt:
      /data-data-pregao="([^"]+)"/.exec(html)?.[1] ?? /id="dataPregao" value="([^"]+)"/.exec(html)?.[1] ?? null,
    lastBidAt: lastBidAtOf(html),
    photos: photosOf(html, lotId),
  };
}

function lotStatusAndBidsOf(
  html: string,
): Pick<LeilaoOnlineLotPage, "statusCode" | "statusText" | "minimumBid" | "lastBid" | "bidCount"> {
  const statusCode = Number(/id="statusLote" value="(\d+)"/.exec(html)?.[1]);
  const bidCount = Number(/Lances<br>\s*<strong>(\d+)<\/strong>/.exec(html)?.[1]);
  const lastBid = plain(/class="lance-atual">\s*R\$\s*([^<]*)</.exec(html)?.[1] ?? "");
  return {
    statusCode: Number.isInteger(statusCode) ? statusCode : null,
    statusText: nonEmpty(plain(/class="status-lote[^"]*">([^<]*)</.exec(html)?.[1] ?? "")),
    minimumBid: /Lance inicial<br>\s*R\$\s*<strong>([\d.,]+)<\/strong>/.exec(html)?.[1] ?? null,
    lastBid: /\d/.test(lastBid) ? lastBid : null,
    bidCount: Number.isInteger(bidCount) ? bidCount : null,
  };
}

/**
 * Especificações do lote: o primeiro parágrafo depois do título. O segundo é o aviso padrão do leiloeiro ("VALOR
 * INICIAL, NÃO CORRESPONDE…", "FRAUDAR LEILÃO É CRIME"), igual em todos os lotes, e fica de fora.
 */
function specsOf(html: string): string | null {
  const block = /class="descricao-leilao">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? "";
  const own = block.split(/<p\b/i)[0] ?? "";
  return nonEmpty(redactVehicleIds(htmlToLines(own).join(" ")));
}

/** Data da primeira linha da tabela de lances (a mais recente). As outras colunas (apelido) não são lidas. */
function lastBidAtOf(html: string): string | null {
  const at = html.indexOf("ultimos-lances-table");
  if (at < 0) return null;
  const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(html.slice(at))?.[1] ?? "";
  return /(\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2})/.exec(body)?.[1] ?? null;
}

/**
 * Fotos do lote no CloudFront do site (`/img/leiloes/{leilão}/lotes/{lote}/…`), na ordem da galeria, sem repetir.
 * Os nomes têm espaço e parênteses ("4 (1).jpg"): a URL é codificada.
 */
function photosOf(html: string, lotId: string): string[] {
  const pattern = new RegExp(
    `href="(${escapeRegExp(LEILAO_ONLINE_IMAGE_ORIGIN)}/img/leiloes/\\d+/lotes/${lotId}/[^"]+)"`,
    "g",
  );
  return filterOriginUrls(
    [...html.matchAll(pattern)].map(([, url]) => encodeURI(decodeHtmlEntities(url ?? ""))),
    `${LEILAO_ONLINE_IMAGE_ORIGIN}/img/leiloes/`,
  );
}

/** Categoria do filtro do site no vocabulário comum; "Diversos" e nomes novos ficam sem (nunca adivinhado). */
export function categoryOfName(name: string): ListingCategory | null {
  return CATEGORY_BY_NAME[normalizePlaceName(name)] ?? null;
}

/** Dado bruto (página + categoria da lista) → anúncio no formato único. */
export function buildLeilaoOnlineListing(raw: LeilaoOnlineRaw, now: Date): ListingInput {
  const vehicle = parseLeilaoOnlineTitle(raw.title, now);
  const auctionAt = raw.auctionAt === null ? null : parseBrasiliaDateTime(raw.auctionAt);
  const status = mapStatus(raw.statusCode, auctionAt, now);
  const currentBid = raw.lastBid === null ? null : parsePositiveBRL(raw.lastBid);
  const description = describe(raw);

  return {
    externalId: raw.lotId,
    url: leilaoOnlineListingUrl(raw.lotId),
    lotNumber: raw.lotNumber,
    title: vehicle.name || "Lote sem descrição",
    vehicle: {
      brand: vehicle.brand,
      model: vehicle.model,
      fipeCode: null,
      fipeName: null,
      modelYear: vehicle.modelYear,
      manufactureYear: vehicle.manufactureYear,
      mileageKm: vehicle.mileageKm,
      fuel: vehicle.fuel,
      color: vehicle.color,
      category: raw.category === null ? null : categoryOfName(raw.category.name),
      recoveryType: null,
      hasKey: hasKeyFromText(description),
    },
    auction: {
      externalId: raw.auctionId,
      // A página não traz o nome do leilão; o dia identifica o evento para o usuário.
      name: auctionAt === null ? `Leilão ${raw.auctionId}` : `Leilão de ${formatDate(auctionAt)}`,
      startsAt: auctionAt,
    },
    sellerName: sellerOf(raw.specs),
    description,
    condition: conditionOf(description),
    startsAt: null,
    endsAt: endOf(raw, status, auctionAt),
    location: placeOf(raw.specs),
    status,
    sourceStatus: raw.statusText,
    currentBid: raw.bidCount === 0 ? null : currentBid,
    minimumBid: raw.minimumBid === null ? null : parsePositiveBRL(raw.minimumBid),
    bidCount: raw.bidCount,
    marketValue: vehicle.marketValue,
    costs: {
      commissionRate: bps(COMMISSION_BPS),
      dispatcherFee: null,
      removalFee: null,
      storageFee: null,
      inspectionFee: null,
      otherFees: null,
    },
    photoUrls: raw.photos,
    raw,
  };
}

/** Descrição, condição e situação a partir de `raw`. */
export function leilaoOnlineDetailsFromRaw(raw: unknown, now: Date): ListingDetails | null {
  const parsed = readLeilaoOnlineRaw(raw);
  if (!parsed) return null;
  const auctionAt = parsed.auctionAt === null ? null : parseBrasiliaDateTime(parsed.auctionAt);
  const description = describe(parsed);
  return {
    description,
    condition: conditionOf(description),
    status: mapStatus(parsed.statusCode, auctionAt, now),
    sourceStatus: parsed.statusText,
  };
}

function mapStatus(code: number | null, auctionAt: Date | null, now: Date): ListingStatus {
  const known = code === null ? undefined : STATUS_BY_CODE[code];
  if (known) return known;
  return auctionAt !== null && auctionAt < now ? "unknown" : "open";
}

/**
 * Os lotes são apregoados em sequência a partir da hora do leilão, e a página não diz quando cada um fecha. Aberto:
 * a hora do leilão. Encerrado com lance: a hora do último lance, que fica a no máximo 2 min do fechamento (prorrogação).
 */
function endOf(raw: LeilaoOnlineRaw, status: ListingStatus, auctionAt: Date | null): Date | null {
  if (status === "open" || raw.lastBidAt === null) return auctionAt;
  const lastBidAt = parseBrasiliaDateTime(raw.lastBidAt);
  if (lastBidAt === null || (auctionAt !== null && lastBidAt < auctionAt)) return auctionAt;
  return lastBidAt;
}

/** Notas do título ("FUNCIONANDO - IPVA 2026 OK") e especificações do lote, sem placa, chassi e Renavam. */
function describe(raw: Pick<LeilaoOnlineRaw, "title" | "specs">): string | null {
  const notes = titleNotes(raw.title);
  const parts = [notes, raw.specs ?? ""].filter((part) => part !== "");
  return cleanDescription(redactVehicleIds(parts.join("\n")));
}

/** Tudo depois do primeiro separador do título: estado e destaques ("FUNCIONANDO - IPVA 2026 OK"). */
function titleNotes(title: string): string {
  return title.split(NOTE_SEPARATOR).slice(1).join(" - ").trim();
}

/** Monta, sucata e marcações citadas no título ou nas especificações ("SINISTRO MÉDIA MONTA", "SUCATA…"). */
function conditionOf(description: string | null): ListingInput["condition"] {
  return { ...parseConditionNotes(description), inspection: null, inspectionNotes: null };
}

/** "LOCALIZAÇÃO PARA RETIRADA EM SÃO PAULO/SP." Sem a frase, local desconhecido (nunca adivinhado). */
function placeOf(specs: string | null): ListingInput["location"] {
  const match = /RETIRADA EM\s+([^/;,.]+?)\s*\/\s*([A-Za-z]{2})\b/i.exec(specs ?? "");
  const state = match?.[2] ? stateCode(match[2]) : null;
  const city = match?.[1]?.trim() ?? null;
  return city && state
    ? { yardName: null, city, state, address: null }
    : { yardName: null, city: null, state: null, address: null };
}

/** "COMITENTE: P. FÍSICA" nas especificações; o nome do leilão na lista é descrição do evento, não o vendedor. */
function sellerOf(specs: string | null): string | null {
  return nonEmpty(/COMITENTE:\s*([^-;]+?)\s*(?:\s-\s|;|$)/i.exec(specs ?? "")?.[1] ?? "");
}
