import { normalizePlaceName } from "../place";
import { BRAND_ALIASES } from "../vehicle-key";
import {
  BRAND_BY_MODEL,
  BRAND_PREFIX_PATTERN,
  FIPE_BRAND_NAMES,
  GENERIC_BRAND_WORDS,
  MULTI_FIPE_BRAND_NAMES,
  WRAPPER_BRANDS,
} from "./brand-tables";
import type { FipeOption } from "./types";

type BrandResolution = { matchedBrands: FipeOption[]; model: string | null };

/**
 * Todas as marcas da FIPE compatíveis com a marca do anúncio, em ordem de prioridade (parte exata antes de palavra
 * inteira). Necessário porque a FIPE divide montadoras por época ("Caoa Chery" 2021+ e "Caoa Chery/Chery" 2009–2020).
 */
export function matchFipeBrands(brand: string | null, brands: readonly FipeOption[]): FipeOption[] {
  if (brand === null) return [];
  const plain = normalizePlaceName(brand).replace(BRAND_PREFIX_PATTERN, "").trim();
  if (plain === "") return [];
  const multi = MULTI_FIPE_BRAND_NAMES[plain];
  const candidateNames = multi ?? [FIPE_BRAND_NAMES[plain] ?? plain];
  const names = new Set(candidateNames.flatMap((name) => [name, BRAND_ALIASES[name] ?? name]));
  const partsOf = (label: string) => [
    normalizePlaceName(label),
    ...label
      .split(/\s+-\s+|\//)
      .map((part) => normalizePlaceName(part))
      .map((part) => BRAND_ALIASES[part] ?? part),
  ];

  const exact = brands.filter((option) => partsOf(option.label).some((part) => names.has(part)));
  const exactCodes = new Set(exact.map((option) => option.code));
  const byWord = brands.filter(
    (option) =>
      !exactCodes.has(option.code) &&
      normalizePlaceName(option.label)
        .split(" ")
        .some((word) => !GENERIC_BRAND_WORDS.has(word) && names.has(word)),
  );
  return [...exact, ...byWord];
}

/** Primeira marca da FIPE compatível com a marca do anúncio. */
export function matchFipeBrand(brand: string | null, brands: readonly FipeOption[]): FipeOption | null {
  return matchFipeBrands(brand, brands)[0] ?? null;
}

/** Casos de abreviação partida no ponto/espaço ("M." + "BENZ ...", "H." + "DAVIDSON ...", "RANGE" + "ROVER ..."). */
function resolveSplitAbbreviation(
  normBrand: string,
  rawModel: string,
  brands: readonly FipeOption[],
): BrandResolution | null {
  if ((normBrand === "M." || normBrand === "M") && /^BENZ\b/i.test(rawModel)) {
    return {
      matchedBrands: matchFipeBrands("MERCEDES BENZ", brands),
      model: rawModel.replace(/^BENZ[/\s]*/i, "").trim() || null,
    };
  }
  if (normBrand === "H." && /^DAVIDSON\b/i.test(rawModel)) {
    return {
      matchedBrands: matchFipeBrands("HARLEY DAVIDSON", brands),
      model: rawModel.replace(/^DAVIDSON[/\s]*/i, "").trim() || null,
    };
  }
  if (normBrand === "RANGE" && /^ROVER\b/i.test(rawModel)) {
    return { matchedBrands: matchFipeBrands("LAND ROVER", brands), model: `RANGE ${rawModel}` };
  }
  if (normBrand === "HYUNDAIAZERA") {
    return { matchedBrands: matchFipeBrands("HYUNDAI", brands), model: rawModel ? `AZERA ${rawModel}` : "AZERA" };
  }
  return null;
}

function unwrapWrapperBrand(rawModel: string, brands: readonly FipeOption[]): BrandResolution | null {
  const cleaned = rawModel
    .replace(/^MODELO:?\s*/i, "")
    .replace(/^(?:EXTRA|BASCULANTE)\s+/i, "")
    .replace(/^(?:I|IMP)[./\\]\s*/i, "")
    .trim();
  const slash = cleaned.indexOf("/");
  if (slash > 0 && slash < cleaned.length - 1) {
    const candidateBrand = cleaned.slice(0, slash).trim();
    const candidateModel = cleaned.slice(slash + 1).trim();
    const found = matchFipeBrands(candidateBrand, brands);
    if (found.length > 0) {
      return { matchedBrands: found, model: stripLeadingBrand(candidateModel, candidateBrand, found) };
    }
  }
  const unwrapped = extractBrandFromModel(cleaned, brands);
  if (unwrapped !== null) return unwrapped;
  const byLastWord = extractBrandFromLastWord(cleaned, null, brands);
  if (byLastWord !== null) return byLastWord;
  const inferred = BRAND_BY_MODEL[normalizePlaceName(cleaned).split(/\s+/)[0] ?? ""];
  if (!inferred) return null;
  const found = matchFipeBrands(inferred, brands);
  return found.length > 0 ? { matchedBrands: found, model: cleaned } : null;
}

function resolveGluedOrTrailingBrand(
  normBrand: string,
  rawModel: string,
  brands: readonly FipeOption[],
): BrandResolution | null {
  // Marca veio com modelo grudado ("VW GOL CITY (TREND)" | "TITAN 1.0..."): primeira palavra é a marca.
  const brandWords = normBrand.split(/\s+/).filter(Boolean);
  if (brandWords.length >= 2 && brandWords[0] && !GENERIC_BRAND_WORDS.has(brandWords[0])) {
    const firstFound = matchFipeBrands(brandWords[0], brands);
    if (firstFound.length > 0) {
      const mergedModel = [brandWords.slice(1).join(" "), rawModel].filter(Boolean).join(" ").trim();
      return { matchedBrands: firstFound, model: mergedModel || null };
    }
  }
  // Modelo veio no campo `brand` e a marca no fim de `model` ("CG" | "150 FAN ESI HONDA", "YBR125K" | "YAMAHA").
  if (rawModel !== "") {
    const byLastWord = extractBrandFromLastWord(rawModel, normBrand, brands);
    if (byLastWord !== null) return byLastWord;
  }
  // Modelo inequívoco gravado no campo `brand` ("HB20" | "1.0M UNIQUE", "HILUX" | "SRX LIMITED").
  // Evita falso positivo com pulverizador agrícola "MONTANA RANGER 3000".
  const inferredBrand =
    normBrand === "MONTANA" && /\b(?:RANGER|3000|PARRUDA)\b/i.test(rawModel) ? undefined : BRAND_BY_MODEL[normBrand];
  if (!inferredBrand) return null;
  const found = matchFipeBrands(inferredBrand, brands);
  return found.length > 0
    ? { matchedBrands: found, model: [normBrand, rawModel].filter(Boolean).join(" ").trim() }
    : null;
}

/**
 * Desembrulha marca e modelo quando a fonte gravou prefixo/envelope no campo `brand` ("I", "IMP.", "MARCA", "M.",
 * "H.", "AMBULANCIA", "BAIXADO", "JTA", "VTE"/"VTP"/"VTNE"), gravou modelo no lugar da marca ("HB20", "HILUX") ou
 * repetiu o nome da marca no início do `model`.
 */
export function resolveFipeBrandAndModel(
  brand: string,
  model: string | null,
  brands: readonly FipeOption[],
): BrandResolution {
  const normBrand = normalizePlaceName(brand);
  const rawModel = model === null ? "" : model.trim();

  const split = resolveSplitAbbreviation(normBrand, rawModel, brands);
  if (split !== null) return split;

  // "JTA" importa Suzuki e Zontes: se o modelo começa com uma marca FIPE (ex.: "ZONTES 350E"), ela prevalece.
  if (normBrand === "JTA" && rawModel !== "") {
    const unwrapped = extractBrandFromModel(rawModel, brands);
    if (unwrapped !== null) return unwrapped;
  }

  if (WRAPPER_BRANDS.has(normBrand) && rawModel !== "") {
    const unwrapped = unwrapWrapperBrand(rawModel, brands);
    if (unwrapped !== null) return unwrapped;
  }

  const matchedBrands = matchFipeBrands(brand, brands);
  if (matchedBrands.length > 0) {
    return { matchedBrands, model: model === null ? null : stripLeadingBrand(model, brand, matchedBrands) };
  }

  return resolveGluedOrTrailingBrand(normBrand, rawModel, brands) ?? { matchedBrands: [], model };
}

function extractBrandFromLastWord(
  text: string,
  prefixModel: string | null,
  brands: readonly FipeOption[],
): BrandResolution | null {
  const words = normalizePlaceName(text).split(/\s+/).filter(Boolean);
  const last = words.at(-1);
  if (!last || GENERIC_BRAND_WORDS.has(last)) return null;
  const found = matchFipeBrands(last, brands);
  if (found.length === 0) return null;
  const rest = [prefixModel, ...words.slice(0, -1)].filter(Boolean).join(" ").trim();
  return { matchedBrands: found, model: rest || null };
}

function extractBrandFromModel(text: string, brands: readonly FipeOption[]): BrandResolution | null {
  const words = normalizePlaceName(text).split(/\s+/).filter(Boolean);
  for (const take of [2, 1]) {
    if (words.length < take) continue;
    const candidate = words.slice(0, take).join(" ");
    if (GENERIC_BRAND_WORDS.has(candidate)) continue;
    const found = matchFipeBrands(candidate, brands);
    if (found.length > 0) {
      const rest = words.slice(take).join(" ").trim();
      return { matchedBrands: found, model: rest === "" ? null : rest };
    }
  }
  return null;
}

/** Remove repetição da marca no início do modelo ("PEUGEOT 307 ...", "BENZ/A 190", "RENAULT/LOGAN ..."). */
function stripLeadingBrand(model: string, rawBrand: string, matchedBrands: readonly FipeOption[]): string | null {
  const cleaned = model
    .replace(/^BENZ[/\s]+/i, "")
    .replace(/^[A-Z0-9.]+\//i, (prefix) => {
      const token = normalizePlaceName(prefix.slice(0, -1));
      return token === normalizePlaceName(rawBrand) ? "" : prefix;
    })
    .trim();
  const words = normalizePlaceName(cleaned).split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const brandTokens = new Set<string>();
  const plainBrand = normalizePlaceName(rawBrand).replace(BRAND_PREFIX_PATTERN, "").trim();
  if (plainBrand) {
    brandTokens.add(plainBrand);
    const aliased = FIPE_BRAND_NAMES[plainBrand] ?? BRAND_ALIASES[plainBrand];
    if (aliased) brandTokens.add(aliased);
  }
  for (const option of matchedBrands) {
    for (const part of option.label.split(/\s+-\s+|\//)) {
      const norm = normalizePlaceName(part);
      if (norm) brandTokens.add(norm);
    }
  }
  // Modelo igual à própria marca ("FIAT|FIAT", "GM|CHEVROLET") equivale a sem modelo.
  if (words.length === 1 && words[0] && brandTokens.has(words[0])) return null;
  if (words.length >= 2 && words[0] && brandTokens.has(words[0])) {
    return words.slice(1).join(" ") || null;
  }
  return cleaned;
}
