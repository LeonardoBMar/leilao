import { normalizeNotes } from "@/domain/listings/condition";
import { type Bps, bps, type Cents, parseBRL } from "@/domain/money";

import { parseYear, reaisToCents, uniqueNonEmpty } from "./extract";

const MAX_PLAUSIBLE_MILEAGE_KM = 2_000_000;

/** Converte texto monetário em reais ("R$ 1.500,00") para centavos positivos; zero, negativo ou inválido vira `null`. */
export function parsePositiveBRL(text: string | null | undefined): Cents | null {
  const cleaned = text?.replace(/[^\d.,-]/g, "") ?? "";
  if (cleaned === "") return null;
  const value = parseBRL(cleaned);
  return value !== null && value > 0 ? value : null;
}

/** Reais em número (`24800`) ou texto decimal (`"24800.00"`) → texto positivo normalizado para `raw`; zero/vazio vira `null`. */
export function positiveDecimalText(value: number | string | null): string | null {
  if (value === null) return null;
  const text = String(value).trim();
  return /^\d+(?:\.\d+)?$/.test(text) && Number(text) > 0 ? text : null;
}

/** Texto decimal em reais (`"24800.00"`) → centavos inteiros positivos; zero ou inválido vira `null`. */
export function parsePositiveDecimalReais(text: string | null): Cents | null {
  if (text === null) return null;
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? reaisToCents(value) : null;
}

/** Converte string ISO (ou compatível com `Date`) em `Date`; ausente ou inválida vira `null`. */
export function parseIsoDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Ano com 4 dígitos (validado até o ano seguinte) ou 2 dígitos (pivô no ano seguinte: até `nextYear` é 20xx,
 * acima é 19xx). Evita aceitar anos fora da faixa histórica de veículos (`< 1900`).
 */
export function parseTwoDigitYear(value: string | undefined, now: Date): number | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  const maxYear = now.getUTCFullYear() + 1;
  if (/^\d{4}$/.test(trimmed)) return parseYear(trimmed, maxYear);
  if (!/^\d{2}$/.test(trimmed)) return null;
  const twoDigits = Number(trimmed);
  const pivot = maxYear % 100;
  return twoDigits <= pivot ? 2000 + twoDigits : 1900 + twoDigits;
}

/** Percentual (`5`, `"5,5"`) em pontos-base (0..10.000 `Bps`). Vazio, negativo ou acima de 100% vira `null`. */
export function percentToBps(value: number | string | null | undefined): Bps | null {
  if (value === null || value === undefined) return null;
  const normalized = typeof value === "string" ? value.trim().replace(",", ".") : String(value);
  if (normalized === "") return null;
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 && num <= 100 ? bps(Math.round(num * 100)) : null;
}

/**
 * Quilometragem extraída do primeiro número encontrado no texto (`"45.200 km"` → `45200`).
 * Exige `0 < km < 2_000_000` (D-105): descarta hodômetro zerado (`"0 km"`, usado quando não informado) e
 * concatenações/erros de digitação acima de 2 milhões de km.
 */
export function parseMileageKm(text: string | null | undefined): number | null {
  if (!text) return null;
  const digits = /\d[\d.]*/.exec(text)?.[0]?.replace(/\./g, "");
  const km = digits === undefined ? Number.NaN : Number(digits);
  return Number.isSafeInteger(km) && km > 0 && km < MAX_PLAUSIBLE_MILEAGE_KM ? km : null;
}

/** Infere posse de chave a partir de texto livre ("COM CHAVE", "SEM CHAVES"); ausente ou ambíguo vira `null`. */
export function hasKeyFromText(text: string | null | undefined): boolean | null {
  const normalized = normalizeNotes(text ?? "");
  if (/\bSEM CHAVES?\b/.test(normalized)) return false;
  if (/\bCOM CHAVES?\b/.test(normalized)) return true;
  return null;
}

/** Mantém apenas URLs iniciadas por `originPrefix`, aparadas e sem duplicatas. */
export function filterOriginUrls(urls: readonly string[], originPrefix: string): string[] {
  return uniqueNonEmpty(urls.map((url) => url.trim()).filter((url) => url.startsWith(originPrefix)));
}

/** Guarda de objeto simples (não nulo e não array). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
