import type { Cents } from "../money";
import { fuelOf } from "./criteria";

/** Origens possíveis do valor de mercado gravado em um anúncio (D-47). */
export const MARKET_VALUE_ORIGINS = ["source", "fipe_version", "fipe_family"] as const;
export type MarketValueOrigin = (typeof MARKET_VALUE_ORIGINS)[number];

type VehicleIdentity = {
  brand: string | null;
  model: string | null;
  modelYear: number | null;
  category: string | null;
  fuel?: string | null;
};

/**
 * Piso de valor de mercado plausível (R$ 100,00): descarta valores simbólicos (R$ 0,01 / R$ 1,00) vindos de sites
 * e garante matematicamente que `round(price_cents * 10000 / market_value_cents)` nunca estoura `int4`.
 */
export const MIN_PLAUSIBLE_MARKET_VALUE_CENTS = 10_000;

/**
 * O que a nova leitura de um anúncio faz com o valor de mercado gravado:
 * - `source`: a fonte informou; vale o dela.
 * - `clear`: sem valor e pendente de casamento (anúncio novo, a fonte deixou de informar, ou o veículo mudou e o
 *   valor casado não serve mais).
 * - `keep`: a fonte não informa e o valor casado na FIPE (ou a tentativa sem sucesso) continua valendo.
 */
export function marketValueOnSave(
  previous: (VehicleIdentity & { origin: MarketValueOrigin | null }) | null,
  input: VehicleIdentity & { marketValue: Cents | null },
): { kind: "source"; value: Cents } | { kind: "clear" } | { kind: "keep" } {
  const sourceValue =
    input.marketValue !== null && input.marketValue >= MIN_PLAUSIBLE_MARKET_VALUE_CENTS ? input.marketValue : null;
  if (sourceValue !== null) return { kind: "source", value: sourceValue };
  if (previous === null || previous.origin === "source") return { kind: "clear" };
  const changed =
    previous.brand !== input.brand ||
    previous.model !== input.model ||
    previous.modelYear !== input.modelYear ||
    previous.category !== input.category ||
    fuelOf(previous.fuel ?? null) !== fuelOf(input.fuel ?? null);
  return changed ? { kind: "clear" } : { kind: "keep" };
}
