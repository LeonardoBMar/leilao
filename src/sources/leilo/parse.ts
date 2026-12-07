import { z } from "zod";

import {
  cleanDescription,
  EMPTY_CONDITION,
  type InspectionResult,
  type ListingCondition,
  normalizeNotes,
  parseConditionNotes,
  worstDamage,
} from "@/domain/listings/condition";
import { splitBrandModel } from "@/domain/listings/place";
import { type ListingInput, type ListingStatus, toListingCategory } from "@/domain/listings/types";
import { err, ok, type Result } from "@/lib/result";

import { LEILO_IMAGE_ORIGIN } from "../image-origins";
import { filterOriginUrls, isRecord, parseIsoDate, percentToBps } from "../shared/coerce";
import { extractAssignedJson, extractJsonLd, parseYear as toYear, reaisToCents } from "../shared/extract";
import { redactVehicleIds } from "../shared/redact";
import type { ListingDetails, ParseError } from "../types";
import { type LeiloLot, leiloLotSchema, type LeiloVehicleLd, leiloVehicleLdSchema } from "./schema";

const BASE_URL = "https://leilo.com.br";
/** Fotos só do CDN do Leilo: é a origem liberada na CSP (`listingImageOrigins`, D-29). */
const PHOTO_ORIGIN = `${LEILO_IMAGE_ORIGIN}/`;

export const leiloListingUrl = (externalId: string) => `${BASE_URL}/lote/${externalId}/`;

/**
 * Situações do Leilo com significado confirmado em páginas reais (fixtures em ./fixtures, 21 e 28/09/2026).
 * O que não estiver aqui não é adivinhado: vira `open` antes do fim e `unknown` depois (docs/PLANO-COLETA.md §8).
 * - AgPagamento: arrematado, aguardando pagamento (JSON-LD SoldOut, lance ≥ mínimo).
 * - Condicional: lance à espera da aprovação do vendedor; revisitado até virar venda ou negativa.
 * - CondicionalNegada: vendedor recusou o lance condicional. A página sai do ar logo depois (HTTP 404).
 * - NaoArrematado: sem lance válido.
 */
const STATUS_BY_SITUACAO: Record<string, ListingStatus> = {
  Criado: "open",
  EmLoteamento: "open",
  LiberadoLeilao: "open",
  Pago: "sold",
  AgPagamento: "sold",
  Condicional: "conditional",
  CondicionalNegada: "unsold",
  NaoArrematado: "unsold",
  Retirado: "withdrawn",
};

/** Laudo cautelar como o Leilo escreve. "AUSENTE" e desconhecidos ficam `null`. */
const INSPECTION_BY_LAUDO: Record<string, InspectionResult> = {
  APROVADO: "approved",
  "APROVADO COM OBSERVACOES": "approved_with_notes",
  REPROVADO: "rejected",
};
/** Categoria do Leilo que já é classificação de dano. */
const SALVAGE_CATEGORY = "Sucatas";

const pageStateSchema = z.object({ elastic: z.object({ lotePaginaAtualData: z.unknown() }) });

/** Página de lote do Leilo → anúncio no formato único. Estado da página primeiro, JSON-LD como reserva (D-27). */
export function parseLeiloListingPage(html: string, now: Date): Result<ListingInput, ParseError> {
  const state = pageStateSchema.safeParse(extractAssignedJson(html, "window.__INITIAL_STATE__"));
  const rawLot = state.success ? state.data.elastic.lotePaginaAtualData : null;
  const lot = rawLot === null ? null : leiloLotSchema.safeParse(rawLot);
  const ld = findVehicleLd(html);

  if (lot?.success) return ok(fromLot(lot.data, sanitizeRaw(rawLot), ld, now));
  if (ld) {
    const fallback = fromLd(ld, now);
    return fallback ? ok(fallback) : err("invalid_data");
  }
  return err(rawLot === null ? "missing_data" : "invalid_data");
}

/** Descrição, condição e situação a partir do lote guardado em `raw` (o mesmo objeto, sem fotos e sem quem deu lance). */
export function leiloDetailsFromRaw(raw: unknown, now: Date): ListingDetails | null {
  const lot = leiloLotSchema.safeParse(raw);
  if (!lot.success) return null;
  return {
    ...detailsOf(lot.data),
    status: mapStatus(lot.data.situacao ?? null, parseIsoDate(lot.data.dataFim), now),
    sourceStatus: lot.data.situacao ?? null,
  };
}

function detailsOf(lot: LeiloLot): Pick<ListingDetails, "description" | "condition"> {
  return {
    description: cleanDescription(lot.descricao ? redactVehicleIds(lot.descricao) : null),
    condition: conditionOf(lot),
  };
}

type LdAvailableAt = NonNullable<NonNullable<LeiloVehicleLd["offers"]>["availableAtOrFrom"]>;

function locationFrom(loc: LeiloLot["localizacao"], ldAt: LdAvailableAt | null | undefined): ListingInput["location"] {
  const local: Partial<NonNullable<LeiloLot["localizacao"]>> = loc ?? {};
  const place: Partial<LdAvailableAt> = ldAt ?? {};
  const address: Partial<NonNullable<LdAvailableAt["address"]>> = place.address ?? {};
  return {
    yardName: local.nome ?? place.name ?? null,
    city: local.cidade ?? address.addressLocality ?? null,
    state: normalizeState(local.estado ?? address.addressRegion),
    address: local.endereco ?? address.streetAddress ?? null,
  };
}

function vehicleFromLot(lot: LeiloLot, ld: LeiloVehicleLd | null): ListingInput["vehicle"] {
  const split = splitBrandModel(lot.nome);
  const v: Partial<NonNullable<LeiloLot["veiculo"]>> = lot.veiculo ?? {};
  const l: Partial<LeiloVehicleLd> = ld ?? {};
  return {
    brand: v.infocarMarca ?? split.brand,
    model: v.infocarModelo ?? split.model,
    fipeCode: v.infocarFipeCodigo ?? null,
    fipeName: v.infocarFipeNome ?? null,
    modelYear: v.anoModelo ?? toYear(l.vehicleModelDate),
    manufactureYear: v.anoFabricacao ?? null,
    mileageKm: v.km ?? toInt(l.mileageFromOdometer?.value),
    // O estado abrevia ("Fle"); o JSON-LD traz o nome completo ("Flex").
    fuel: l.fuelType ?? v.combustivel ?? null,
    color: v.cor ?? l.color ?? null,
    category: toListingCategory(lot.tipo ?? l.category),
    recoveryType: v.retomada ?? null,
    hasKey: v.possuiChave ?? null,
  };
}

function costsFrom(rawValue: LeiloLot["valor"]): ListingInput["costs"] {
  const v: Partial<NonNullable<LeiloLot["valor"]>> = rawValue ?? {};
  return {
    commissionRate: percentToBps(v.comissaoPorcentagem),
    dispatcherFee: centsOrNull(v.despachante),
    removalFee: centsOrNull(v.remocao),
    storageFee: centsOrNull(v.depositoDeBens),
    inspectionFee: centsOrNull(v.vistoria),
    otherFees: centsOrNull(v.outros),
  };
}

function bidsFrom(rawValue: LeiloLot["valor"]) {
  const bidCount = rawValue?.lance?.quantidade ?? null;
  const bid = rawValue?.lance?.valor;
  return {
    currentBid: bid == null || bidCount === 0 ? null : reaisToCents(bid),
    minimumBid: centsOrNull(rawValue?.minimo),
    bidCount,
  };
}

function auctionFromLot(rawAuction: LeiloLot["leilao"]): ListingInput["auction"] {
  const a: Partial<NonNullable<LeiloLot["leilao"]>> = rawAuction ?? {};
  return {
    externalId: a.id ?? null,
    name: a.nome ?? null,
    startsAt: parseIsoDate(a.data),
  };
}

function fromLot(lot: LeiloLot, raw: unknown, ld: LeiloVehicleLd | null, now: Date): ListingInput {
  const endsAt = parseIsoDate(lot.dataFim) ?? parseIsoDate(ld?.offers?.availabilityEnds);
  const statusTag = lot.situacao ?? null;

  return {
    externalId: lot.id,
    url: leiloListingUrl(lot.id),
    lotNumber: lot.numero == null ? null : String(lot.numero),
    title: lot.nome,
    vehicle: vehicleFromLot(lot, ld),
    auction: auctionFromLot(lot.leilao),
    sellerName: lot.comitente?.nome ?? null,
    ...detailsOf(lot),
    startsAt: parseIsoDate(lot.dataInicio) ?? parseIsoDate(ld?.offers?.availabilityStarts),
    endsAt,
    location: locationFrom(lot.localizacao, ld?.offers?.availableAtOrFrom),
    status: mapStatus(statusTag, endsAt, now),
    sourceStatus: statusTag,
    ...bidsFrom(lot.valor),
    marketValue: lot.veiculo?.valorMercado ? reaisToCents(lot.veiculo.valorMercado) : null,
    costs: costsFrom(lot.valor),
    photoUrls: filterOriginUrls(lot.fotosUrls ?? ld?.image ?? [], PHOTO_ORIGIN),
    raw,
  };
}

function vehicleFromLd(ld: LeiloVehicleLd): ListingInput["vehicle"] {
  const split = splitBrandModel(ld.name);
  return {
    brand: ld.brand?.name ?? split.brand,
    model: ld.model ?? split.model,
    fipeCode: null,
    fipeName: null,
    modelYear: toYear(ld.vehicleModelDate),
    manufactureYear: null,
    mileageKm: toInt(ld.mileageFromOdometer?.value),
    fuel: ld.fuelType ?? null,
    color: ld.color ?? null,
    category: toListingCategory(ld.category),
    recoveryType: null,
    hasKey: null,
  };
}

/** Reserva: só o núcleo, quando o estado da página não existe mais ou mudou de forma. Sem id na URL: `null`. */
function fromLd(ld: LeiloVehicleLd, now: Date): ListingInput | null {
  const externalId = /\/lote\/([0-9a-f-]{36})/i.exec(ld.url)?.[1]?.toLowerCase();
  if (!externalId) return null;
  const offers = ld.offers;
  const endsAt = parseIsoDate(offers?.availabilityEnds);
  const availability = offers?.availability?.split("/").at(-1) ?? null;
  const status: ListingStatus = availability === "InStock" ? "open" : mapStatus(null, endsAt, now);

  return {
    externalId,
    url: leiloListingUrl(externalId),
    lotNumber: ld.sku == null ? null : String(ld.sku),
    title: ld.name,
    vehicle: vehicleFromLd(ld),
    auction: { externalId: null, name: null, startsAt: null },
    sellerName: null,
    description: null,
    condition: EMPTY_CONDITION,
    startsAt: parseIsoDate(offers?.availabilityStarts),
    endsAt,
    location: locationFrom(null, offers?.availableAtOrFrom),
    status,
    sourceStatus: availability === null ? null : `ld:${availability}`,
    // Sem o estado da página não dá para separar lance dado de lance inicial: não registra lance.
    currentBid: null,
    minimumBid: null,
    bidCount: null,
    marketValue: null,
    costs: costsFrom(null),
    photoUrls: filterOriginUrls(ld.image ?? [], PHOTO_ORIGIN),
    raw: ld,
  };
}

function conditionOf(lot: LeiloLot): ListingCondition {
  const notes = parseConditionNotes(lot.descricao);
  const laudo = lot.laudoCautelarResultado
    ? INSPECTION_BY_LAUDO[normalizeNotes(lot.laudoCautelarResultado)]
    : undefined;
  return {
    damageLevel: worstDamage(notes.damageLevel, lot.tipo === SALVAGE_CATEGORY ? "salvage" : null),
    flags: notes.flags,
    inspection: laudo ?? null,
    inspectionNotes: cleanDescription(
      lot.laudoCautelarObservacao ? redactVehicleIds(lot.laudoCautelarObservacao) : null,
    ),
  };
}

function mapStatus(situacao: string | null, endsAt: Date | null, now: Date): ListingStatus {
  const known = situacao === null ? undefined : STATUS_BY_SITUACAO[situacao];
  if (known) return known;
  return endsAt !== null && endsAt < now ? "unknown" : "open";
}

function findVehicleLd(html: string): LeiloVehicleLd | null {
  for (const block of extractJsonLd(html)) {
    const parsed = leiloVehicleLdSchema.safeParse(block);
    if (!parsed.success) continue;
    const types = [parsed.data["@type"]].flat();
    if (types.includes("Vehicle")) return parsed.data;
  }
  return null;
}

/** Guarda o lote original sem fotos (vão para `photoUrls`), sem quem deu lance e sem placa/chassi/Renavam. */
function sanitizeRaw(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const { fotosUrls: _photos, ...rest } = raw;
  const next: Record<string, unknown> = { ...rest };
  if (typeof next.descricao === "string") next.descricao = redactVehicleIds(next.descricao);
  if (typeof next.laudoCautelarObservacao === "string") {
    next.laudoCautelarObservacao = redactVehicleIds(next.laudoCautelarObservacao);
  }
  const value = next.valor;
  if (!isRecord(value) || !isRecord(value.lance)) return next;
  const { apelido: _nickname, cidade: _city, ...lance } = value.lance;
  return { ...next, valor: { ...value, lance } };
}

const toInt = (value: number | null | undefined) => (value == null ? null : Math.round(value));
const centsOrNull = (value: number | null | undefined) => (value == null ? null : reaisToCents(value));

function normalizeState(value: string | null | undefined): string | null {
  const state = value?.trim().toUpperCase();
  return state && /^[A-Z]{2}$/.test(state) ? state : null;
}
