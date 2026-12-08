import { EMPTY_CONDITION, type ListingCondition, parseConditionNotes, worstDamage } from "@/domain/listings/condition";
import { stateCode } from "@/domain/listings/place";
import type { ListingInput, ListingStatus } from "@/domain/listings/types";
import type { Cents } from "@/domain/money";
import { err, ok, type Result } from "@/lib/result";

import { SUPERBID_IMAGE_ORIGIN } from "../image-origins";
import { filterOriginUrls, parseIsoDate, percentToBps } from "../shared/coerce";
import { htmlToLines, nonEmpty, parseBrasiliaDateTime, parseJson, plainUpper, reaisToCents } from "../shared/extract";
import { redactVehicleIds } from "../shared/redact";
import type { ListingDetails, ParseError } from "../types";
import { superbidListingUrl } from "./discover";
import {
  readSuperbidRaw,
  superbidListSchema,
  type SuperbidOffer,
  superbidOfferSchema,
  type SuperbidRaw,
} from "./schema";
import { superbidCategoryOf, superbidVehicleOf } from "./vehicle";

export {
  parseSuperbidClosedList,
  parseSuperbidExternalId,
  parseSuperbidList,
  SUPERBID_BASE_URL,
  SUPERBID_CATEGORY_IDS,
  SUPERBID_MAX_PAGES,
  SUPERBID_NAME,
  SUPERBID_PAGE_SIZE,
  superbidClosedListUrl,
  type SuperbidListedOffer,
  superbidListingUrl,
  superbidListUrl,
  superbidOfferApiUrl,
} from "./discover";
export { type SuperbidRaw } from "./schema";
export { parseSuperbidTitle } from "./vehicle";

const PHOTO_PREFIX = `${SUPERBID_IMAGE_ORIGIN}/photos/`;
const KNOWN_FEES: ReadonlySet<string> = new Set(["ESTADIA", "REMOCAO"]);
/** Linha da descrição curta o bastante para ser dado do lote, e não texto padrão de edital. */
const MAX_NOTE_LINE = 160;

/** Resposta da consulta de uma oferta pelo id. `ok(null)`: a API não conhece a oferta. */
export function parseSuperbidOffer(json: string, offerId: string): Result<SuperbidRaw | null, ParseError> {
  const list = superbidListSchema.safeParse(parseJson(json));
  if (!list.success) return err("missing_data");
  const [item] = list.data.offers;
  if (item === undefined) return ok(null);
  const offer = superbidOfferSchema.safeParse(item);
  if (!offer.success) return err("invalid_data");
  if (String(offer.data.id) !== offerId) return err("invalid_data");
  return ok(rawOf(offer.data));
}

function rawOf(offer: SuperbidOffer): SuperbidRaw {
  const { product, auction } = offer;
  const commission = offer.groupOffer?.commissionPercent ?? offer.commercialCondition?.auctioneerCommissionPercent;
  return {
    offerId: String(offer.id),
    lotNumber: offer.lotNumber == null ? null : String(offer.lotNumber),
    title: redactVehicleIds(product.shortDesc.replace(/\s+/g, " ").trim()),
    description: superbidDescriptionOf(product.detailedDescription),
    ...superbidProductMeta(product),
    ...superbidBidState(offer),
    auction: superbidAuctionOf(auction),
    endsAt: offer.endDateTime == null ? null : new Date(offer.endDateTime).toISOString(),
    location: superbidLocationOf(product.location),
    seller: nonEmpty(offer.seller?.company?.[0]?.fantasyName) ?? nonEmpty(offer.store?.name),
    commissionPercent: commission ?? null,
    fees: superbidFeesOf(offer.paymentItems),
    photos: superbidPhotosOf(product.galleryJson),
  };
}

function superbidProductMeta(
  product: SuperbidOffer["product"],
): Pick<SuperbidRaw, "brand" | "model" | "categoryId" | "subcategoryId" | "subcategory"> {
  return {
    brand: nonEmpty(product.brand?.description),
    model: nonEmpty(product.model?.description),
    categoryId: product.subCategory?.category?.id ?? null,
    subcategoryId: product.subCategory?.id ?? null,
    subcategory: nonEmpty(product.subCategory?.description),
  };
}

function superbidBidState(
  offer: SuperbidOffer,
): Pick<SuperbidRaw, "statusCode" | "removed" | "hasWinner" | "bidCount" | "price" | "initialBid"> {
  return {
    statusCode: offer.offerStatus.statusCode,
    removed: offer.offerStatus.removed === true,
    hasWinner: Object.keys(offer.winnerBid ?? {}).length > 0,
    bidCount: offer.totalBids ?? 0,
    price: offer.price ?? null,
    initialBid: offer.offerDetail?.initialBidValue ?? null,
  };
}

function superbidDescriptionOf(detailedDescription: string | null | undefined): string[] {
  return htmlToLines(detailedDescription ?? "")
    .filter((line) => !/^CHASSI\b/.test(plainUpper(line)))
    .map((line) => redactVehicleIds(line));
}

function superbidAuctionOf(auction: SuperbidOffer["auction"]): SuperbidRaw["auction"] {
  return {
    id: String(auction.id),
    name: nonEmpty(auction.desc),
    opensAt: localToIso(auction.beginDate),
    endsAt: localToIso(auction.endDate),
  };
}

function superbidLocationOf(location: SuperbidOffer["product"]["location"]): SuperbidRaw["location"] {
  return {
    city: nonEmpty(location?.city),
    state: nonEmpty(location?.state),
    country: nonEmpty(location?.country),
  };
}

function superbidFeesOf(paymentItems: SuperbidOffer["paymentItems"]): SuperbidRaw["fees"] {
  return (paymentItems ?? []).flatMap((item) =>
    item.value == null || item.value <= 0
      ? []
      : [{ name: nonEmpty(item.mapDescriptionTranslator?.pt_BR), value: item.value }],
  );
}

function superbidPhotosOf(galleryJson: SuperbidOffer["product"]["galleryJson"]): string[] {
  return filterOriginUrls(
    (galleryJson ?? []).flatMap((file) => (file.type === "photo" && file.link ? [file.link] : [])),
    PHOTO_PREFIX,
  );
}

/**
 * Desfecho pelo código de situação da oferta (levantamento de 10/10/2026, docs/PLANO-COLETA.md §2.11). O site mostra
 * "Encerrado" para quase tudo e a flag `sold` não vem nos encerrados, então o código decide:
 * - `1` aberto (inclusive depois do fim, enquanto o site não processa: o coletor revisita);
 * - `3` vencedor com lance na reserva ou acima: vendido;
 * - `7` vencedor com lance abaixo da reserva: condicional (à espera do vendedor);
 * - `6` sem lance: retirado se a oferta saiu do evento (`removed`), senão não vendido.
 * Outros códigos (`11`, `80` e novos) ficam desconhecidos depois do fim; nada é adivinhado.
 */
function mapStatus(raw: SuperbidRaw, now: Date): ListingStatus {
  switch (raw.statusCode) {
    case 1:
      return "open";
    case 3:
      return raw.hasWinner && raw.bidCount > 0 ? "sold" : "unknown";
    case 7:
      return raw.hasWinner ? "conditional" : "unknown";
    case 6:
      if (raw.removed) return "withdrawn";
      return raw.bidCount === 0 ? "unsold" : "unknown";
    default: {
      const endsAt = parseIsoDate(raw.endsAt);
      return endsAt !== null && endsAt.getTime() > now.getTime() ? "open" : "unknown";
    }
  }
}

/** Título sem o final da placa e as referências internas do vendedor ("(ID.: 51671)", "(Ref.: 53136)"). */
function titleOf(raw: SuperbidRaw): string {
  const title = raw.title
    .replace(/,?\s*\bPLACA\b.*$/i, "")
    .replace(/\s*\((?:ID|REF)\.?:[^)]*\)/gi, "")
    .replace(/\s*\bID\.?:?\s*#\S+/i, "")
    .replace(/[\s,]+$/, "")
    .trim();
  return title === "" ? `Veículo sem descrição (lote ${raw.lotNumber ?? raw.offerId})` : title;
}

/** "Jundiaí - SP" → cidade e UF; a UF também vem por extenso em `state`. */
function placeOf(raw: SuperbidRaw): { city: string | null; state: string | null } {
  const city = raw.location.city;
  const match = city === null ? null : /^(.*?)\s+-\s+([A-Z]{2})$/.exec(city.trim());
  const state =
    (match?.[2] ? stateCode(match[2]) : null) ?? (raw.location.state ? stateCode(raw.location.state) : null);
  return { city: nonEmpty(match ? match[1] : city), state };
}

function feeOf(raw: SuperbidRaw, name: string): Cents | null {
  const values = raw.fees.filter((fee) => plainUpper(fee.name ?? "") === name).map((fee) => fee.value);
  return values.length === 0 ? null : reaisToCents(values.reduce((sum, value) => sum + value, 0));
}

function otherFeesOf(raw: SuperbidRaw): Cents | null {
  const values = raw.fees.filter((fee) => !KNOWN_FEES.has(plainUpper(fee.name ?? ""))).map((fee) => fee.value);
  return values.length === 0 ? null : reaisToCents(values.reduce((sum, value) => sum + value, 0));
}

/**
 * As descrições trazem longos textos padrão ("…airbags acionados ou ausentes…") e negações ("Rastreador e GNV
 * não/não aplicável"), que marcariam todo lote. Marcações saem só do título; o nível de dano, do título, da
 * subcategoria e das linhas curtas da descrição ("VEÍCULO RECUPERADO MÉDIA MONTA.").
 */
function conditionOf(raw: SuperbidRaw, salvage: boolean): ListingCondition {
  const fromTitle = parseConditionNotes(raw.title);
  const notes = [raw.title, raw.subcategory ?? "", ...raw.description.filter((line) => line.length <= MAX_NOTE_LINE)];
  const level = parseConditionNotes(notes.join("\n")).damageLevel;
  const damageLevel = salvage ? worstDamage(level, "salvage") : level;
  return { ...EMPTY_CONDITION, damageLevel, flags: fromTitle.flags };
}

function descriptionOf(raw: SuperbidRaw): string | null {
  return raw.description.length > 0 ? raw.description.join("\n") : null;
}

export function buildSuperbidListing(raw: SuperbidRaw, now: Date): ListingInput {
  const vehicle = superbidVehicleOf(raw);
  const place = placeOf(raw);
  const auctionEndsAt = parseIsoDate(raw.auction.endsAt);
  const hasBids = raw.bidCount > 0 && raw.price !== null;

  return {
    externalId: raw.offerId,
    url: superbidListingUrl(raw.offerId),
    lotNumber: raw.lotNumber,
    title: titleOf(raw),
    vehicle: {
      brand: vehicle.brand,
      model: vehicle.model,
      fipeCode: null,
      fipeName: null,
      modelYear: vehicle.years.modelYear,
      manufactureYear: vehicle.years.manufactureYear,
      mileageKm: vehicle.mileageKm,
      fuel: vehicle.fuel,
      color: vehicle.color,
      category: superbidCategoryOf(raw, vehicle),
      recoveryType: null,
      hasKey: null,
    },
    // Os lotes de um evento encerram juntos, no fim dele: é a data do leilão.
    auction: { externalId: raw.auction.id, name: raw.auction.name, startsAt: auctionEndsAt },
    sellerName: raw.seller,
    description: descriptionOf(raw),
    condition: conditionOf(raw, vehicle.salvage),
    startsAt: parseIsoDate(raw.auction.opensAt),
    endsAt: parseIsoDate(raw.endsAt),
    location: { yardName: null, city: place.city, state: place.state, address: null },
    status: mapStatus(raw, now),
    sourceStatus: String(raw.statusCode),
    // Com lance, `price` é o maior lance; sem lance, é o lance inicial.
    currentBid: hasBids && raw.price !== null ? reaisToCents(raw.price) : null,
    minimumBid: raw.initialBid === null || raw.initialBid === 0 ? null : reaisToCents(raw.initialBid),
    bidCount: raw.bidCount,
    // A API não informa valor de mercado: o coletor casa na FIPE (D-47).
    marketValue: null,
    costs: {
      commissionRate: percentToBps(raw.commissionPercent),
      dispatcherFee: null,
      removalFee: feeOf(raw, "REMOCAO"),
      storageFee: feeOf(raw, "ESTADIA"),
      inspectionFee: null,
      otherFees: otherFeesOf(raw),
    },
    photoUrls: filterOriginUrls(raw.photos, PHOTO_PREFIX),
    raw,
  };
}

export function superbidDetailsFromRaw(raw: unknown, now: Date): ListingDetails | null {
  const parsed = readSuperbidRaw(raw);
  if (!parsed) return null;
  return {
    description: descriptionOf(parsed),
    condition: conditionOf(parsed, superbidVehicleOf(parsed).salvage),
    status: mapStatus(parsed, now),
    sourceStatus: String(parsed.statusCode),
  };
}

/** Data em texto no fuso de São Paulo, sem horário de verão desde 2019 ("2026-10-09 16:54:00" → UTC). */
function localToIso(text: string | null | undefined): string | null {
  if (!text) return null;
  return parseBrasiliaDateTime(text)?.toISOString() ?? null;
}
