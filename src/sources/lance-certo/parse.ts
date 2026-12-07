import { normalizeNotes, parseConditionNotes, worstDamage } from "@/domain/listings/condition";
import { stateCode } from "@/domain/listings/place";
import type { ListingInput, ListingStatus } from "@/domain/listings/types";
import { type Cents, cents, parseBRL } from "@/domain/money";

import { LANCE_CERTO_IMAGE_ORIGIN } from "../image-origins";
import { filterOriginUrls, parseIsoDate } from "../shared/coerce";
import { decodeHtmlEntities, htmlToText as plain, nonEmpty, parseBrasiliaDateTime } from "../shared/extract";
import { REDACTED, redactVehicleIds } from "../shared/redact";
import type { ListingDetails } from "../types";
import { lanceCertoExternalId, lanceCertoListingUrl } from "./discover";
import { type LanceCertoRaw, readLanceCertoRaw } from "./schema";
import { parseLanceCertoDescription } from "./vehicle";

export {
  auctionStateOf,
  LANCE_CERTO_BASE_URL,
  LANCE_CERTO_NAME,
  lanceCertoAuctionUrl,
  type LanceCertoCard,
  lanceCertoExternalId,
  lanceCertoHomeUrl,
  lanceCertoListingUrl,
  parseLanceCertoAuctionPage,
  parseLanceCertoHome,
  splitLanceCertoExternalId,
} from "./discover";
export {
  isLanceCertoVehicle,
  isLanceCertoVehicleCard,
  type LanceCertoVehicle,
  parseLanceCertoDescription,
} from "./vehicle";

type LotPage = Omit<LanceCertoRaw, "auctionState">;

/**
 * Página de um lote. `"gone"`: o site devolve a página vazia (lote que não existe ou fora deste edital). `null`: a
 * página não tem o formato esperado (o site mudou).
 */
export function parseLanceCertoLotPage(html: string, edital: string, lotId: string): LotPage | "gone" | null {
  if (!html.includes("ContentPlaceHolder1_lblStatus")) return null;
  if (span(html, "lblID") === null) return "gone";
  const bidCount = Number(span(html, "lblLanceNumero") ?? "");
  const value = span(html, "lblValorAtual");
  const fraction = span(html, "lblValroCentavo") ?? ",00";
  const adminFee = /TAXA ADMINISTRATIVA:?\s*R\$\s*([\d.]+,\d{2})/i.exec(span(html, "lblAnotacao") ?? "")?.[1];
  return {
    edital,
    lotId,
    lotNumber: span(html, "lblLote"),
    statusText: span(html, "lblStatus"),
    bid: value === null ? null : parseBRL(`${value}${fraction}`),
    bidCount: Number.isInteger(bidCount) ? bidCount : 0,
    startingBid: parseBRL(span(html, "lblLanceinicial") ?? ""),
    adminFee: adminFee ? parseBRL(adminFee) : null,
    endsAt: recifeDate(span(html, "lblDataleilao"))?.toISOString() ?? null,
    seller: span(html, "lblComitente"),
    notes: span(html, "lblAnotacao"),
    // Placa, chassi, Renavam e número do motor saem já aqui: nem o `raw` os guarda (D-40).
    description: cleanLanceCertoDescription(rawSpan(html, "lblOutros") ?? ""),
    photos: filterOriginUrls(
      [...html.matchAll(/data-lightbox="leilao" href="([^"]+)"/g)].map(([, url = ""]) => url),
      `${LANCE_CERTO_IMAGE_ORIGIN}/controle/galeria/`,
    ),
  };
}

/**
 * Descrição sem identificadores. As linhas do Detran e da PRF vêm em colunas separadas por tabulação (placa, UF,
 * marca/modelo, Renavam, chassi, motor, anos, cor…): colunas que são um código só (letras e números, 7 ou mais) saem.
 * No texto livre, a redação comum e o número do motor depois do rótulo.
 */
export function cleanLanceCertoDescription(html: string): string {
  const text = decodeHtmlEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, " "));
  const lines = text
    .split(/\r?\n/)
    .map((line) =>
      line
        .split("\t")
        .map((field) => field.replace(/\s+/g, " ").trim())
        .filter((field) => field !== "" && !/^(?=[A-Z0-9*-]*\d)[A-Z0-9*-]{7,}$/i.test(field))
        .join(", "),
    )
    .filter((line) => line !== "");
  return redactVehicleIds(lines.join(" "))
    .replace(/\b(MOTOR)(\s*(?:N[º°O.]*)?\s*:?\s*)(?=[A-Z0-9-]*\d)[A-Z0-9-]{6,}/gi, `$1$2${REDACTED}`)
    .replace(/\b\d{9,11}\b/g, REDACTED);
}

/** Dado bruto → anúncio no formato único. */
export function buildLanceCertoListing(raw: LanceCertoRaw, now: Date): ListingInput {
  const vehicle = parseLanceCertoDescription(raw.description, raw.notes);
  const endsAt = parseIsoDate(raw.endsAt);
  const externalId = lanceCertoExternalId(raw.edital, raw.lotId);
  const hasBids = (raw.bidCount ?? 0) > 0;

  return {
    externalId,
    url: lanceCertoListingUrl(externalId),
    lotNumber: raw.lotNumber,
    title: vehicle.name ?? (raw.description.slice(0, 80) || "Lote sem descrição"),
    vehicle: {
      brand: vehicle.brand,
      model: vehicle.model,
      fipeCode: null,
      fipeName: null,
      modelYear: vehicle.modelYear,
      manufactureYear: vehicle.manufactureYear,
      mileageKm: null,
      fuel: null,
      color: vehicle.color,
      category: vehicle.category,
      recoveryType: null,
      hasKey: null,
    },
    auction: { externalId: raw.edital, name: raw.seller ?? raw.edital, startsAt: null },
    sellerName: raw.seller,
    description: raw.description || null,
    condition: conditionOf(raw),
    startsAt: null,
    endsAt,
    location: placeOf(raw.seller, raw.auctionState),
    status: mapStatus(raw, endsAt, now),
    sourceStatus: raw.statusText,
    // Sem lance, o "valor atual" da página é o lance inicial.
    currentBid: hasBids ? asCents(raw.bid) : null,
    minimumBid: asCents(raw.startingBid),
    bidCount: raw.bidCount,
    marketValue: null,
    costs: {
      commissionRate: null,
      dispatcherFee: null,
      removalFee: null,
      storageFee: null,
      inspectionFee: null,
      otherFees: asCents(raw.adminFee),
    },
    photoUrls: raw.photos,
    raw,
  };
}

/** Descrição, condição e situação a partir de `raw`. */
export function lanceCertoDetailsFromRaw(raw: unknown, now: Date): ListingDetails | null {
  const parsed = readLanceCertoRaw(raw);
  if (!parsed) return null;
  return {
    description: parsed.description || null,
    condition: conditionOf(parsed),
    status: mapStatus(parsed, parseIsoDate(parsed.endsAt), now),
    sourceStatus: parsed.statusText,
  };
}

/**
 * Situação da página. O site não diz "vendido": depois do pregão o lote fica "Encerrado" com o valor vencedor, e o que
 * não foi vendido fica "Suspenso" (listado como "RETIRADO" no leilão). Em leilão de órgão público o maior lance é a
 * venda, então "Encerrado" com lance é vendido pelo valor atual (decisão do usuário, D-69); sem lance, não vendido.
 */
function mapStatus(
  raw: Pick<LanceCertoRaw, "statusText" | "bidCount" | "bid">,
  endsAt: Date | null,
  now: Date,
): ListingStatus {
  const status = normalizeNotes(raw.statusText ?? "");
  if (/VENDID|ARREMATAD/.test(status)) return "sold";
  if (/CONDICION/.test(status)) return "conditional";
  if (/ENCERRAD/.test(status)) return (raw.bidCount ?? 0) > 0 && raw.bid !== null ? "sold" : "unsold";
  if (/SUSPENS|RETIRAD|CANCELAD/.test(status)) return "withdrawn";
  if (/ABERT|BREVE|LOTEAMENTO|DOU-LHE|PREGAO/.test(status)) return "open";
  return endsAt !== null && endsAt < now ? "unknown" : "open";
}

function conditionOf(raw: Pick<LanceCertoRaw, "description" | "notes">): ListingInput["condition"] {
  const text = `${raw.description} ${raw.notes ?? ""}`;
  const notes = parseConditionNotes(text);
  const salvage = /\bSUCATA\b/.test(normalizeNotes(text)) ? "salvage" : null;
  return { ...notes, damageLevel: worstDamage(notes.damageLevel, salvage), inspection: null, inspectionNotes: null };
}

/**
 * Município e UF. Comitente de prefeitura: o município dele ("PREF MUNICIPAL DE IBIMIRIM/PE"); outro comitente com UF
 * no fim ("SPRF PE", "DETRAN PE"): só a UF; sem isso, a UF do leilão. Pátio e endereço não vêm no lote.
 */
export function placeOf(seller: string | null, auctionState: string | null): ListingInput["location"] {
  const name = normalizeNotes(seller ?? "");
  const cityHall =
    /\bPREF(?:EITURA|\.)?\s+(?:M\.|MUN\.?|MUNICIPAL)\s+(?:D[AEO]S?\s+)?(.+?)\s*(?:[-–/]\s*|\s+)([A-Z]{2})$/.exec(name);
  const cityHallState = cityHall?.[2] ? stateCode(cityHall[2]) : null;
  if (cityHall?.[1] && cityHallState) {
    return { yardName: null, city: cityHall[1].trim(), state: cityHallState, address: null };
  }
  const sellerState = /(?:[-–/]\s*|\s)([A-Z]{2})$/.exec(name)?.[1];
  return {
    yardName: null,
    city: null,
    state: (sellerState ? stateCode(sellerState) : null) ?? auctionState,
    address: null,
  };
}

/** "30/09/2026  10h00" no horário de Recife (UTC−3, sem horário de verão). */
function recifeDate(text: string | null): Date | null {
  const match = /\d{2}\/\d{2}\/\d{4}\s+\d{1,2}h(?:\d{2})?/.exec(text ?? "");
  return match ? parseBrasiliaDateTime(match[0]) : null;
}

function asCents(value: number | null): Cents | null {
  return value === null || value <= 0 ? null : cents(value);
}

/** Texto de um `<span id="ContentPlaceHolder1_…">`, sem marcação; vazio vira `null`. */
function span(html: string, id: string): string | null {
  const value = rawSpan(html, id);
  return value === null ? null : nonEmpty(plain(value));
}

function rawSpan(html: string, id: string): string | null {
  return new RegExp(`id="ContentPlaceHolder1_${id}"[^>]*>([\\s\\S]*?)</span>`).exec(html)?.[1] ?? null;
}
