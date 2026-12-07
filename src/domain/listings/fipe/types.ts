import type { Cents } from "../../money";
import type { FuelKey } from "../criteria";
import type { ListingCategory } from "../types";

/** Tipos de veículo da FIPE: 1 carros e utilitários, 2 motos, 3 caminhões e ônibus. */
export type FipeVehicleType = 1 | 2 | 3;

/**
 * Motivos de `kind = "none"` que representam divergência real (veículo fora da tabela FIPE), e não pendência de
 * revisão manual: implemento/máquina sem FIPE, ano fora da faixa da tabela, ou decisão manual.
 */
export const NON_FIPE_REASONS = ["out_of_fipe", "year_out_of_range", "manual"] as const;
export type NonFipeReason = (typeof NON_FIPE_REASONS)[number];

export function isRealFipeDivergence(reason: string | null): boolean {
  return reason !== null && (NON_FIPE_REASONS as readonly string[]).includes(reason);
}

/** Item das listas da FIPE (marca ou modelo): código e nome como a FIPE escreve. */
export type FipeOption = { code: string; label: string };

export type FipeModelChoice =
  /** Uma versão isolada no topo. */
  | { kind: "version"; code: string }
  /** Versões empatadas no topo: o valor é a mediana delas, se forem parecidas. */
  | { kind: "family"; codes: string[] }
  | { kind: "none"; reason: "no_model" | "no_candidates" | "too_many" };

export type FipeValue = { value: Cents; fipeCode: string };

export type FipeMatch = {
  origin: "fipe_version" | "fipe_family";
  value: Cents;
  /** Código FIPE da versão casada; nulo na família (várias versões). */
  fipeCode: string | null;
};

export type FipeTable = { code: string; month: Date };

export type FipeVehicle = {
  brand: string | null;
  model: string | null;
  modelYear: number | null;
  fuel: string | null;
  category: ListingCategory | null;
};

/** O que a chave da correlação guarda, já normalizado. */
export type FipeVehicleIdentity = {
  key: string;
  brand: string;
  model: string | null;
  modelYear: number;
  fuel: FuelKey | null;
  category: ListingCategory;
};

/** Versão escolhida da FIPE, como a correlação guarda: código, combustível e nome. */
export type FipeMatchModel = { code: string; fuel: number; label: string };
