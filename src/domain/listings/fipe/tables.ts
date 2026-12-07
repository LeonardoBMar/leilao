import { fuelOf } from "../criteria";
import { normalizePlaceName } from "../place";
import type { ListingCategory, ListingStatus } from "../types";
import type { FipeTable, FipeVehicleType } from "./types";

const TYPE_BY_CATEGORY: Partial<Record<ListingCategory, FipeVehicleType>> = {
  Carros: 1,
  Utilitarios: 1,
  Motos: 2,
  Pesados: 3,
};

/** Sem categoria de veículo (sucata sem tipo, equipamentos, imóveis) não se tenta. */
export function fipeVehicleType(category: ListingCategory | null): FipeVehicleType | null {
  return category === null ? null : (TYPE_BY_CATEGORY[category] ?? null);
}

/**
 * Tipos a tentar, em ordem. Picape grande, furgão e utilitário ficam entre carros e caminhões conforme a fonte (a RAM
 * 2500 ou Transit vem como "pesado", mas a FIPE lista em carros; Daily Chassi pode vir como "carros" ou "utilitários",
 * mas está em caminhões): se o primeiro tipo não casar nenhum modelo, tenta o outro.
 */
export function fipeVehicleTypes(category: ListingCategory | null): FipeVehicleType[] {
  const type = fipeVehicleType(category);
  if (type === null) return [];
  if (category === "Carros" || category === "Utilitarios") return [1, 3];
  if (category === "Pesados") return [3, 1];
  // Carros esporadicamente categorizados como "Motos" pela fonte (ex.: Jimny, Grand Vitara, Blazer) tentam tipo 1
  // só se o tipo 2 (primário) não casar nenhum modelo.
  if (category === "Motos") return [2, 1];
  return [type];
}

/** Primeiro ano presente na tabela FIPE por tipo (carros 1985, motos 1990, caminhões 1981). */
export const FIPE_MIN_YEAR: Readonly<Record<FipeVehicleType, number>> = {
  1: 1985,
  2: 1990,
  3: 1981,
};

/**
 * Códigos de combustível da FIPE a consultar, por preferência: 1 gasolina, 2 álcool, 3 diesel, 4 elétrico, 5 flex,
 * 6 híbrido, 7 gás natural. Os modelos de todos eles entram juntos na escolha: a FIPE lista a moto flex antiga como
 * gasolina, elétricos como 4, e híbridos como 6 (ou 1/5 em híbridos leves).
 */
export function fipeFuelCodes(type: FipeVehicleType, fuel: string | null): number[] {
  const key = fuelOf(fuel);
  if (key === "diesel") return [3];
  if (key === "eletrico") return [4, 6, 1, 5];
  if (type === 2) return [1, 5, 4];
  if (type === 3) return [3, 1, 4, 7];
  if (key === "flex") return [5, 1, 2, 6];
  if (key === "gasolina") return [1, 5, 6];
  return [5, 1, 3, 4, 6];
}

/** Primeiro dia do mês, em UTC. */
export function monthOf(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

/**
 * Mês da tabela FIPE do anúncio: o do fim, se já encerrou (a venda de abril recebe a FIPE de abril); senão, o da
 * primeira coleta.
 */
export function fipeReferenceMonth(listing: { status: ListingStatus; endsAt: Date | null; firstSeenAt: Date }): Date {
  return monthOf(listing.status !== "open" && listing.endsAt !== null ? listing.endsAt : listing.firstSeenAt);
}

/** Tabela do mês; sem ela (ainda não publicada, ou anterior à primeira), a mais próxima antes, senão a mais antiga. */
export function pickFipeTable(month: Date, tables: readonly FipeTable[]): FipeTable | null {
  const sorted = [...tables].sort((a, b) => b.month.getTime() - a.month.getTime());
  return sorted.find((table) => table.month.getTime() <= month.getTime()) ?? sorted.at(-1) ?? null;
}

const MONTHS = [
  "JANEIRO",
  "FEVEREIRO",
  "MARCO",
  "ABRIL",
  "MAIO",
  "JUNHO",
  "JULHO",
  "AGOSTO",
  "SETEMBRO",
  "OUTUBRO",
  "NOVEMBRO",
  "DEZEMBRO",
];

/** "outubro/2026 " (como a FIPE escreve) → 1º de outubro de 2026, UTC. */
export function parseFipeMonth(text: string): Date | null {
  const match = /^([A-Z]+)\s*(?:\/|DE)\s*(\d{4})$/.exec(normalizePlaceName(text));
  const month = match?.[1] ? MONTHS.indexOf(match[1]) : -1;
  return match?.[2] && month >= 0 ? new Date(Date.UTC(Number(match[2]), month, 1)) : null;
}
