import { stripHtmlToText } from "@/domain/html";
import { redactVehicleIds } from "@/domain/redact";

import { detectAuctioneer, findBrand, fold, MOTO_BRANDS, MOTO_MODEL_HINTS, normalizeUrl } from "./catalog";
import {
  extractAdminFeeCents,
  extractBidCents,
  extractCommissionBps,
  extractDamageLevel,
  extractDateIso,
  extractFuel,
  extractLocation,
  extractLotNumber,
  extractMileage,
  extractModelAndVersion,
  extractYears,
} from "./extractors";
import { extractStructuredMeta } from "./structured-meta";
import type { ImportConfidence, ParsedExternalLot, StructuredMeta } from "./types";

export {
  IMPORT_PARSER_IDS,
  type ImportConfidence,
  type ImportParserId,
  type ImportPreviewResult,
  type ParsedExternalLot,
} from "./types";

function resolveVehicleIdentity(
  meta: StructuredMeta,
  plain: string,
  combined: string,
): { brand: string | null; model: string | null; vehicleVersion: string | null } {
  const titleSource = redactVehicleIds(meta.title ?? plain.split("\n")[0] ?? combined);
  const brandFromMeta = meta.brand ? findBrand(meta.brand) : null;
  const brandInTitle = findBrand(titleSource);
  const brandMatch = brandFromMeta ?? brandInTitle ?? findBrand(combined);
  const brand = brandMatch?.brand ?? (meta.brand ? redactVehicleIds(meta.brand).toUpperCase().slice(0, 40) : null);

  let model = meta.model ? redactVehicleIds(meta.model) : null;
  let vehicleVersion: string | null = null;
  if (!model && brandMatch) {
    const lineForModel = brandInTitle ? titleSource : redactVehicleIds(combined);
    const matchInLine = brandInTitle ?? findBrand(lineForModel);
    if (matchInLine) {
      const extracted = extractModelAndVersion(lineForModel, matchInLine);
      model = extracted.model ? redactVehicleIds(extracted.model) : null;
      vehicleVersion = extracted.version ? redactVehicleIds(extracted.version) : null;
    }
  }
  return { brand, model, vehicleVersion };
}

function computeConfidence(
  brand: string | null,
  model: string | null,
  modelYear: number | null,
  currentBidCents: number | null,
  lotNumber: string | null,
): ImportConfidence {
  const coreCount = [brand, model, modelYear].filter((value) => value !== null).length;
  if (coreCount === 3 && (currentBidCents !== null || lotNumber !== null)) return "high";
  return coreCount >= 2 ? "medium" : "low";
}

/**
 * Extrai dados estruturados de um lote externo a partir de texto colado, HTML e/ou URL do leiloeiro.
 * Redige placa completa, chassi e Renavam antes de retornar `notes`.
 */
export function parseExternalLot(input: { url?: string | null; content: string }): ParsedExternalLot {
  const meta = extractStructuredMeta(input.content);
  const lotUrl = normalizeUrl(input.url) ?? meta.url;
  const plain = stripHtmlToText(input.content);
  const combined = [meta.title, meta.description, plain].filter(Boolean).join("\n");
  const folded = fold(combined);

  const { parserId, auctioneer, defaultCommissionBps } = detectAuctioneer(lotUrl, folded);
  const lotNumber = extractLotNumber(combined, lotUrl);
  const { brand, model, vehicleVersion } = resolveVehicleIdentity(meta, plain, combined);

  const years = extractYears(combined);
  const modelYear = meta.modelYear ?? years.modelYear;
  const manufactureYear = years.manufactureYear;
  const mileageKm = meta.mileageKm ?? extractMileage(combined);
  const fuel = extractFuel(folded);
  const damageLevel = extractDamageLevel(folded);
  const currentBidCents = extractBidCents(folded) ?? meta.priceCents;
  const commissionRateBps = extractCommissionBps(folded) ?? defaultCommissionBps;
  const otherFeesCents = extractAdminFeeCents(folded);
  const { city, state } = extractLocation(combined);
  const startsAtIso = extractDateIso(combined);

  const isMotoBrand = brand !== null && MOTO_BRANDS.some((entry) => entry.canonical === brand);
  const isMotorcycle = isMotoBrand || MOTO_MODEL_HINTS.test(folded);

  const rawNotes = (meta.description ?? plain.slice(0, 600)).trim();
  const notes = rawNotes.length > 0 ? redactVehicleIds(rawNotes).slice(0, 1_500) : null;
  const auctionName = city && state ? `${auctioneer} — ${city}/${state}` : `${auctioneer} (importado)`;
  const confidence = computeConfidence(brand, model, modelYear, currentBidCents, lotNumber);

  return {
    parserId,
    auctioneer,
    auctionName,
    lotNumber,
    brand,
    model,
    vehicleVersion,
    manufactureYear,
    modelYear,
    mileageKm,
    fuel,
    damageLevel,
    currentBidCents,
    commissionRateBps,
    otherFeesCents,
    city,
    state,
    startsAtIso,
    lotUrl,
    notes,
    isMotorcycle,
    confidence,
  };
}
