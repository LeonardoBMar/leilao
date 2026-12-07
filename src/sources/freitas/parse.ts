import { cleanDescription, normalizeNotes, parseConditionNotes, worstDamage } from "@/domain/listings/condition";
import { normalizePlaceName, stateCode } from "@/domain/listings/place";
import type { ListingInput, ListingStatus } from "@/domain/listings/types";
import { formatDate } from "@/lib/format";

import { hasKeyFromText, parsePositiveBRL, percentToBps } from "../shared/coerce";
import { htmlToLines, htmlToText as plain, nonEmpty, parseBrasiliaDateTime } from "../shared/extract";
import { redactVehicleIds } from "../shared/redact";
import type { ListingDetails } from "../types";
import { categoryOfType, FREITAS_YARDS, freitasExternalId, freitasListingUrl } from "./discover";
import { type FreitasCard, type FreitasPage, type FreitasRaw, readFreitasRaw } from "./schema";
import { freitasTitleOf, freitasVehicleOf } from "./vehicle";

export {
  FREITAS_AGENDA_URL,
  FREITAS_BASE_URL,
  FREITAS_NAME,
  FREITAS_PAGE_SIZE,
  FREITAS_YARDS,
  type FreitasAuction,
  freitasExternalId,
  type FreitasFilter,
  freitasListingUrl,
  freitasListUrl,
  freitasPhotosUrl,
  freitasTypesUrl,
  isFreitasAgendaPage,
  isFreitasEmptyList,
  isVehicleAuction,
  parseFreitasAgenda,
  parseFreitasCards,
  parseFreitasExternalId,
  parseFreitasPhotos,
  parseFreitasTypes,
} from "./discover";
export {
  FREITAS_CONDITION_ORDER,
  FREITAS_CONDITIONS,
  type FreitasCard,
  type FreitasCondition,
  type FreitasPage,
  type FreitasRaw,
} from "./schema";

/**
 * Situação no botão do cartão do lote. Vistas em 01/10/2026: "ABERTO PARA LANCES", "VENDIDO", "CONDICIONAL",
 * "SEM LICITANTES", "RETIRADO" e "BAIXA OFERTA". Baixa oferta não está explicada no site e fica sem mapa:
 * desconhecida depois do fim, como toda situação desconhecida.
 */
const STATUS_BY_TEXT: Record<string, ListingStatus> = {
  "ABERTO PARA LANCES": "open",
  ABERTO: "open",
  "EM LOTEAMENTO": "open",
  "EM BREVE": "open",
  VENDIDO: "sold",
  CONDICIONAL: "conditional",
  "SEM LICITANTES": "unsold",
  "SEM LICITANTE": "unsold",
  RETIRADO: "withdrawn",
};

/** A resposta é a página de erro do site ("Ocorreu um erro!"), como a do lote vendido. */
export function isFreitasErrorPage(html: string): boolean {
  return /<title>\s*Ocorreu um erro!/i.test(html);
}

/** Lê a página do lote. `null`: não é a página de um lote (formato mudou ou página de erro). */
export function parseFreitasPage(rawHtml: string): FreitasPage | null {
  if (isFreitasErrorPage(rawHtml) || !rawHtml.includes("Descrição completa")) return null;
  // Partes comentadas repetem textos (e o modelo do servidor); ficam de fora.
  const html = rawHtml.replace(/<!--[\s\S]*?-->/g, "");
  const after = (marker: string, pattern: RegExp) => {
    const at = html.indexOf(marker);
    return at < 0 ? null : (pattern.exec(html.slice(at + marker.length))?.[1] ?? null);
  };
  const tags = [...html.matchAll(/fa-circle-check"><\/i>([^<]+)</g)].map(([, tag]) => plain(tag ?? ""));
  const notes = after("Leia atentamente as condições antes de participar do leilão:", /<div[^>]*>([\s\S]*?)<\/div>/);

  return {
    title: nonEmpty(plain(after("fa-bookmark", /<\/i>([^<]*)</) ?? "")),
    description: nonEmpty(plain(after("Descrição completa:", /text-align:justify;">([\s\S]*?)<\/div>/) ?? "")),
    tags: tags.filter((tag) => tag !== ""),
    notes: notes === null ? null : nonEmpty(htmlToLines(notes).join(" ")),
    commissionPercent: /([\d.,]+)%<\/span>\s*referente à comissão/.exec(html)?.[1] ?? null,
    operationalFee: /Despesas operacionais no valor de\s*<span[^>]*>\s*R\$\s*([\d.,]+)/.exec(html)?.[1] ?? null,
    minimumBid: /R\$\s*([\d.,]+)<\/div>\s*<small[^>]*>Lance Inicial/.exec(html)?.[1] ?? null,
    opensAt: plain(after("Abertura p/ lances:", /<td>([^<]*)</) ?? "") || null,
    yardAddress: nonEmpty(plain(after("Visitação/Retirada:", /<\/span>([^<]*)</) ?? "")),
  };
}

/** Cartão (+ filtros, + página se aberto) → anúncio no formato único. */
export function buildFreitasListing(raw: FreitasRaw, photoUrls: readonly string[], now: Date): ListingInput {
  const { card, page } = raw;
  const externalId = freitasExternalId(raw.auctionId, card.lotNumber);
  const vehicle = freitasVehicleOf(card.description, now);
  const auctionAt = parseBrasiliaDateTime(`${card.date} ${card.time}`);
  const value = parsePositiveBRL(card.valueText);
  const hasBids = normalizeNotes(card.valueLabel) === "MAIOR LANCE";

  return {
    externalId,
    url: freitasListingUrl(externalId),
    lotNumber: card.lotLabel,
    title: freitasTitleOf(page?.title ?? null, vehicle),
    vehicle: {
      brand: vehicle.brand,
      model: vehicle.model,
      fipeCode: null,
      fipeName: null,
      modelYear: vehicle.modelYear,
      manufactureYear: vehicle.manufactureYear,
      mileageKm: null,
      fuel: vehicle.fuel,
      color: vehicle.color,
      category: raw.typeName === null ? null : categoryOfType(raw.typeName),
      recoveryType: nonEmpty(card.origin),
      hasKey: hasKeyFromText(describe(raw)),
    },
    auction: {
      externalId: raw.auctionId,
      // O cartão não traz o nome do leilão; o dia identifica o evento para o usuário.
      name: auctionAt === null ? `Leilão ${raw.auctionId}` : `Leilão de ${formatDate(auctionAt)}`,
      startsAt: auctionAt,
    },
    sellerName: null,
    description: describe(raw),
    condition: conditionOf(raw),
    startsAt: page?.opensAt ? parseBrasiliaDateTime(page.opensAt) : null,
    // Pregão sequencial: o lote é apregoado a partir da hora do leilão. É a melhor data de fim que o site dá.
    endsAt: auctionAt,
    location: placeOf(raw),
    status: mapStatus(card.statusText, auctionAt, now),
    sourceStatus: nonEmpty(card.statusText),
    currentBid: hasBids ? value : null,
    minimumBid: page?.minimumBid ? parsePositiveBRL(page.minimumBid) : hasBids ? null : value,
    bidCount: hasBids ? null : 0,
    marketValue: null,
    costs: {
      commissionRate: percentToBps(page?.commissionPercent),
      dispatcherFee: null,
      removalFee: null,
      storageFee: null,
      inspectionFee: null,
      otherFees: parsePositiveBRL(page?.operationalFee),
    },
    photoUrls: photoUrls.length > 0 ? [...photoUrls] : card.photo ? [card.photo] : [],
    raw,
  };
}

/** Descrição, condição e situação a partir de `raw`. */
export function freitasDetailsFromRaw(raw: unknown, now: Date): ListingDetails | null {
  const parsed = readFreitasRaw(raw);
  if (!parsed) return null;
  return {
    description: describe(parsed),
    condition: conditionOf(parsed),
    status: mapStatus(parsed.card.statusText, parseBrasiliaDateTime(`${parsed.card.date} ${parsed.card.time}`), now),
    sourceStatus: nonEmpty(parsed.card.statusText),
  };
}

function describe(raw: Pick<FreitasRaw, "card" | "page">): string | null {
  const { card, page } = raw;
  const parts = page
    ? [page.description ?? card.description, page.tags.join(" / "), page.notes ?? ""]
    : [card.description];
  return cleanDescription(redactVehicleIds(parts.filter((part) => part !== "").join("\n")));
}

/** Monta e sucata pelo filtro do site; o texto ainda pode citar uma mais grave e as marcações (circulação vedada…). */
function conditionOf(raw: FreitasRaw): ListingInput["condition"] {
  const fromText = parseConditionNotes(describe(raw));
  return {
    ...fromText,
    damageLevel: worstDamage(raw.damage, fromText.damageLevel),
    inspection: null,
    inspectionNotes: null,
  };
}

/** Lote ainda aberto, pela situação do cartão: só então a página do lote existe e vale a requisição. */
export function isFreitasOpen(card: Pick<FreitasCard, "statusText">): boolean {
  return STATUS_BY_TEXT[normalizePlaceName(card.statusText)] === "open";
}

function mapStatus(text: string, endsAt: Date | null, now: Date): ListingStatus {
  const known = STATUS_BY_TEXT[normalizePlaceName(text)];
  if (known) return known;
  return endsAt !== null && endsAt < now ? "unknown" : "open";
}

/**
 * Local: o endereço de retirada da página (aberto) ou, sem ela, a cidade do pátio do filtro. Endereço termina em
 * "- CIDADE/UF"; o site escreve "SANTA BARBARA D OESTE", que vira "D'OESTE" para casar com o IBGE.
 */
function placeOf(raw: FreitasRaw): ListingInput["location"] {
  const yard = raw.yardId === null ? undefined : FREITAS_YARDS[raw.yardId];
  const address = raw.page?.yardAddress ?? null;
  const match = address ? /^(.*)\s-\s*([^-/]+?)\s*\/\s*([A-Z]{2})$/i.exec(address) : null;
  const city = match?.[2] ? match[2].replace(/\bD\s+(?=[AEIOU])/gi, "D'") : null;
  const state = match?.[3] ? stateCode(match[3]) : null;
  if (city && state) {
    // Mesma cidade do pátio: o nome da tabela, bem escrito ("Santo André" e não "SANTO ANDRE").
    const sameCity = yard?.state === state && normalizePlaceName(yard.city) === normalizePlaceName(city);
    return {
      yardName: yard?.name ?? null,
      city: sameCity ? yard.city : city,
      state,
      address: match?.[1]?.trim() || null,
    };
  }
  if (yard) return { yardName: yard.name, city: yard.city, state: yard.state, address };
  return { yardName: null, city: null, state: null, address };
}
