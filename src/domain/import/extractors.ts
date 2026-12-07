import type { DamageLevel } from "@/domain/listings/condition";
import { type Bps, bps, BRL_MONEY_CAPTURE, type Cents, parseFlexibleBRL } from "@/domain/money";
import { isStateCode } from "@/domain/research/state-codes";

import { fold } from "./catalog";

export function extractModelAndVersion(
  sourceLine: string,
  brandMatch: { matchedToken: string; index: number },
): { model: string | null; version: string | null } {
  const afterBrand = sourceLine
    .slice(brandMatch.index + brandMatch.matchedToken.length)
    .replace(/^[\s/\-–:]+/, "")
    .split(/\b(?:19\d{2}|20\d{2})\b|[|•\n,;]|\b(?:flex|gasolina|diesel|etanol|eletrico|hibrido|lote|km)\b/i)[0]
    ?.trim();

  if (!afterBrand || afterBrand.length < 2) return { model: null, version: null };

  const tokens = afterBrand.split(/\s+/).filter(Boolean);
  const model = tokens.slice(0, 2).join(" ").slice(0, 60);
  const version = tokens.length > 2 ? tokens.slice(2).join(" ").slice(0, 120) : null;
  return { model: model || null, version };
}

export function extractYears(text: string): { manufactureYear: number | null; modelYear: number | null } {
  const slashMatch = /\b(19[5-9]\d|20[0-3]\d)\s*[/\-]\s*(19[5-9]\d|20[0-3]\d)\b/.exec(text);
  if (slashMatch) {
    const fab = Number(slashMatch[1]);
    const mod = Number(slashMatch[2]);
    if (mod >= fab && mod - fab <= 2) {
      return { manufactureYear: fab, modelYear: mod };
    }
  }

  const labeledMatch = /(?:ano(?:\s+modelo)?|modelo)\s*:?\s*(19[5-9]\d|20[0-3]\d)\b/i.exec(fold(text));
  if (labeledMatch) {
    return { manufactureYear: null, modelYear: Number(labeledMatch[1]) };
  }

  const standalone = /\b(19[8-9]\d|20[0-2]\d)\b/.exec(text);
  if (standalone) {
    return { manufactureYear: null, modelYear: Number(standalone[1]) };
  }

  return { manufactureYear: null, modelYear: null };
}

export function extractMileage(text: string): number | null {
  const folded = fold(text);
  const patterns = [
    /(?:km|quilometragem|hodometro|odometro)\s*:?\s*(\d{1,3}(?:\.\d{3})+|\d{1,7})\b/i,
    /\b(\d{1,3}(?:\.\d{3})+|\d{2,6})\s*km\b/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(folded);
    if (match?.[1]) {
      const km = Number(match[1].replace(/\./g, ""));
      if (Number.isInteger(km) && km >= 0 && km <= 2_000_000) return km;
    }
  }
  return null;
}

export function extractFuel(folded: string): string | null {
  if (/\bflex\b|alcool\/gasolina|gasolina\/alcool|etanol\/gasolina/i.test(folded)) return "Flex";
  if (/\bhibrid[oa]\b/i.test(folded)) return "Híbrido";
  if (/\beletric[oa]\b/i.test(folded)) return "Elétrico";
  if (/\bdiesel\b/i.test(folded)) return "Diesel";
  if (/\betanol\b|\balcool\b/i.test(folded)) return "Etanol";
  if (/\bgasolina\b/i.test(folded)) return "Gasolina";
  if (/\bgnv\b/i.test(folded)) return "GNV";
  return null;
}

export function extractDamageLevel(folded: string): DamageLevel | null {
  if (/\bsucata\b|circulacao\s+vedada|baixa\s+definitiva/i.test(folded)) return "salvage";
  if (/\bgrande\s+monta\b/i.test(folded)) return "large";
  if (/\bmedia\s+monta\b/i.test(folded)) return "medium";
  if (/\bpequena\s+monta\b/i.test(folded)) return "small";
  return null;
}

export function extractBidCents(folded: string): Cents | null {
  const labeledPatterns = [
    new RegExp(
      `(?:lance\\s+atual|maior\\s+lance|ultimo\\s+lance|valor\\s+atual)[^\\n;]{0,30}?${BRL_MONEY_CAPTURE}`,
      "i",
    ),
    new RegExp(`(?:lance\\s+inicial|valor\\s+inicial|avaliacao)[^\\n;]{0,30}?${BRL_MONEY_CAPTURE}`, "i"),
  ];
  for (const pattern of labeledPatterns) {
    const match = pattern.exec(folded);
    if (match?.[1]) {
      const value = parseFlexibleBRL(match[1].replace(/[.,]+$/, ""));
      if (value !== null && value > 0 && value <= 500_000_000) return value;
    }
  }
  return null;
}

export function extractCommissionBps(folded: string): Bps | null {
  const match =
    /comissao[^;\n]{0,40}?(\d{1,2}(?:[.,]\d{1,2})?)\s*%|(\d{1,2}(?:[.,]\d{1,2})?)\s*%\s*(?:de\s+)?comissao/i.exec(
      folded,
    );
  const raw = match?.[1] ?? match?.[2];
  if (!raw) return null;
  const num = Number(raw.replace(",", "."));
  if (!Number.isFinite(num) || num <= 0 || num > 30) return null;
  return bps(Math.round(num * 100));
}

export function extractAdminFeeCents(folded: string): Cents | null {
  const match = new RegExp(
    `(?:taxa\\s+(?:administrativa|de\\s+logistica|de\\s+patio|operacional)|despesas?\\s+(?:administrativas?|de\\s+logistica|de\\s+patio))[^;\\n]{0,60}?${BRL_MONEY_CAPTURE}`,
    "i",
  ).exec(folded);
  if (!match?.[1]) return null;
  const value = parseFlexibleBRL(match[1].replace(/[.,]+$/, ""));
  if (value === null || value <= 0 || value > 50_000_000) return null;
  return value;
}

export function extractLocation(cleanText: string): { city: string | null; state: string | null } {
  const labeled =
    /(?:p[aá]tio|retirada(?:\s+em)?|local(?:iza[cç][aã]o)?|cidade)\s*:?\s*([A-Za-zÀ-ÿ\s]{2,40})[/\-–]\s*([A-Z]{2})\b/i.exec(
      cleanText,
    );
  if (labeled?.[1] && labeled[2] && isStateCode(labeled[2].toUpperCase())) {
    return { city: labeled[1].trim(), state: labeled[2].toUpperCase() };
  }

  const generic = /\b([A-ZÀ-Ý][a-zà-ÿ]+(?:\s+[A-ZÀ-Ý]?[a-zà-ÿ]+){0,2})\s*[/\-]\s*([A-Z]{2})\b/.exec(cleanText);
  if (generic?.[1] && generic[2] && isStateCode(generic[2])) {
    return { city: generic[1].trim(), state: generic[2] };
  }

  return { city: null, state: null };
}

export function extractDateIso(cleanText: string): string | null {
  const brMatch = /\b(\d{2})\/(\d{2})\/(20\d{2})(?:\s*(?:[aà]s|-)?\s*(\d{2}):(\d{2}))?/.exec(cleanText);
  if (!brMatch) return null;
  const day = Number(brMatch[1]);
  const month = Number(brMatch[2]);
  const year = Number(brMatch[3]);
  const hour = brMatch[4] ? Number(brMatch[4]) : 10;
  const minute = brMatch[5] ? Number(brMatch[5]) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  // Verifica data de calendário real (rejeita 31/02, 31/04, etc. antes do offset UTC-3).
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return null;
  }
  const utc = new Date(Date.UTC(year, month - 1, day, hour + 3, minute, 0));
  if (Number.isNaN(utc.getTime())) return null;
  return utc.toISOString();
}

export function extractLotNumber(cleanText: string, url: string | null): string | null {
  const textMatch = /\blote\s*(?:n[º°.]?\s*)?:?\s*#?\s*([A-Z0-9][A-Z0-9\-/]{0,19})\b/i.exec(cleanText);
  if (textMatch?.[1]) return textMatch[1].toUpperCase();

  if (url) {
    const urlMatch = /\/(?:lot|lote|veiculo|oferta)\/([A-Z0-9\-]{1,20})/i.exec(url);
    if (urlMatch?.[1]) return urlMatch[1].toUpperCase();
  }
  return null;
}
