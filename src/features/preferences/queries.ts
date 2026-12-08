import "server-only";

import { cache } from "react";

import { DEFAULT_BUYER_PROFILE, type UserDefaultOverrides } from "@/domain/finance/defaults";
import { normalizePlaceName, stateCode } from "@/domain/listings/place";
import { resolveRegion } from "@/domain/listings/region";
import { bps, cents } from "@/domain/money";
import { requireUser } from "@/server/auth";
import { type CatalogMunicipality, loadAllMunicipalities } from "@/server/catalog-values";
import { db } from "@/server/db";

import type { MunicipalityOption, RawUserPreferences, UserPreferences } from "./types";

const EMPTY_RAW: RawUserPreferences = {
  buyerProfile: null,
  municipalityIbgeCode: null,
  municipalityLabel: null,
  radiusKm: null,
  desiredMarginRateBps: null,
  riskReserveRateBps: null,
  documentationCost: null,
  towBase: null,
  towPerKm: null,
  towUnknownDistance: null,
  saleDiscountNoneBps: null,
  saleDiscountSmallBps: null,
  saleDiscountMediumBps: null,
  saleDiscountLargeBps: null,
  updatedAt: null,
};

const preferenceSelect = {
  buyerProfile: true,
  municipalityIbgeCode: true,
  radiusKm: true,
  desiredMarginRateBps: true,
  riskReserveRateBps: true,
  documentationCost: true,
  towBase: true,
  towPerKm: true,
  towUnknownDistance: true,
  saleDiscountNoneBps: true,
  saleDiscountSmallBps: true,
  saleDiscountMediumBps: true,
  saleDiscountLargeBps: true,
  onboardingCompletedAt: true,
  updatedAt: true,
  municipality: {
    select: {
      ibgeCode: true,
      name: true,
      state: true,
      latitude: true,
      longitude: true,
    },
  },
} as const;

/**
 * Preferências persistidas do usuário autenticado, memorizadas por requisição (`React.cache`).
 * Qualquer campo ausente cai com segurança para `DEFAULT_REGION` e `DEFAULT_COSTS` / `SALE_DISCOUNT_BPS`.
 */
export const getUserPreferences = cache(async (): Promise<UserPreferences> => {
  const user = await requireUser();
  const row = await db.userPreference.findUnique({
    where: { ownerId: user.id },
    select: preferenceSelect,
  });

  if (!row) {
    return {
      region: resolveRegion(null),
      costOverrides: {},
      raw: EMPTY_RAW,
      hasOverrides: false,
      onboardingCompletedAt: null,
    };
  }

  const raw = toRawPreferences(row);
  return {
    region: resolveRegion({ municipality: row.municipality, radiusKm: row.radiusKm }),
    costOverrides: toCostOverrides(raw),
    raw,
    hasOverrides: hasAnyOverride(raw),
    onboardingCompletedAt: row.onboardingCompletedAt,
  };
});

type PreferenceRow = {
  buyerProfile: RawUserPreferences["buyerProfile"];
  radiusKm: number | null;
  desiredMarginRateBps: number | null;
  riskReserveRateBps: number | null;
  documentationCost: number | null;
  towBase: number | null;
  towPerKm: number | null;
  towUnknownDistance: number | null;
  saleDiscountNoneBps: number | null;
  saleDiscountSmallBps: number | null;
  saleDiscountMediumBps: number | null;
  saleDiscountLargeBps: number | null;
  updatedAt: Date;
  municipality: { ibgeCode: number; name: string; state: string; latitude: number; longitude: number } | null;
};

const toBps = (value: number | null) => (value === null ? null : bps(value));
const toCents = (value: number | null) => (value === null ? null : cents(value));

function toRawPreferences(row: PreferenceRow): RawUserPreferences {
  return {
    buyerProfile: row.buyerProfile,
    municipalityIbgeCode: row.municipality?.ibgeCode ?? null,
    municipalityLabel: row.municipality ? `${row.municipality.name}/${row.municipality.state}` : null,
    radiusKm: row.radiusKm,
    desiredMarginRateBps: toBps(row.desiredMarginRateBps),
    riskReserveRateBps: toBps(row.riskReserveRateBps),
    documentationCost: toCents(row.documentationCost),
    towBase: toCents(row.towBase),
    towPerKm: toCents(row.towPerKm),
    towUnknownDistance: toCents(row.towUnknownDistance),
    saleDiscountNoneBps: toBps(row.saleDiscountNoneBps),
    saleDiscountSmallBps: toBps(row.saleDiscountSmallBps),
    saleDiscountMediumBps: toBps(row.saleDiscountMediumBps),
    saleDiscountLargeBps: toBps(row.saleDiscountLargeBps),
    updatedAt: row.updatedAt,
  };
}

function toCostOverrides(raw: RawUserPreferences): UserDefaultOverrides {
  return {
    buyerProfile: raw.buyerProfile,
    desiredMarginRateBps: raw.desiredMarginRateBps,
    riskReserveRateBps: raw.riskReserveRateBps,
    documentationCost: raw.documentationCost,
    towBase: raw.towBase,
    towPerKm: raw.towPerKm,
    towUnknownDistance: raw.towUnknownDistance,
    saleDiscountNoneBps: raw.saleDiscountNoneBps,
    saleDiscountSmallBps: raw.saleDiscountSmallBps,
    saleDiscountMediumBps: raw.saleDiscountMediumBps,
    saleDiscountLargeBps: raw.saleDiscountLargeBps,
  };
}

function hasAnyOverride(raw: RawUserPreferences): boolean {
  if (raw.buyerProfile !== null && raw.buyerProfile !== DEFAULT_BUYER_PROFILE) return true;
  return [
    raw.municipalityIbgeCode,
    raw.radiusKm,
    raw.desiredMarginRateBps,
    raw.riskReserveRateBps,
    raw.documentationCost,
    raw.towBase,
    raw.towPerKm,
    raw.towUnknownDistance,
    raw.saleDiscountNoneBps,
    raw.saleDiscountSmallBps,
    raw.saleDiscountMediumBps,
    raw.saleDiscountLargeBps,
  ].some((value) => value !== null);
}

/** Busca municípios IBGE por nome (sem acento) e opcionalmente UF (ex.: "Campinas/SP" ou "Campinas"). */
export async function searchMunicipalities(query: string): Promise<MunicipalityOption[]> {
  await requireUser();

  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const [rawName, rawState] = trimmed.split(/[/,-]/).map((part) => part.trim());
  const parsedState = rawState ? stateCode(rawState) : null;
  const nameKey = normalizePlaceName(rawName ?? trimmed);
  if (nameKey.length < 2) return [];

  const all = await loadAllMunicipalities();
  const starts: CatalogMunicipality[] = [];
  const contains: CatalogMunicipality[] = [];

  // Prioriza quem começa com o termo buscado antes de aplicar o limite de 20 itens.
  for (const row of all) {
    if (parsedState && row.state !== parsedState) continue;
    if (row.nameKey.startsWith(nameKey)) starts.push(row);
    else if (row.nameKey.includes(nameKey)) contains.push(row);
  }

  return [...starts, ...contains].slice(0, 20).map((row) => ({
    ibgeCode: row.ibgeCode,
    name: row.name,
    state: row.state,
    label: `${row.name}/${row.state}`,
  }));
}
