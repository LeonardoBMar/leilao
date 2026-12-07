import { fuelOf } from "../criteria";
import type { ListingCategory, ListingStatus } from "../types";
import type { FipeTable, FipeVehicleType } from "./types";

/**
 * Tipos a tentar, em ordem. Picape grande, furgão e utilitário ficam entre carros e caminhões conforme a fonte (a RAM
 * 2500 ou Transit vem como "pesado", mas a FIPE lista em carros; Daily Chassi pode vir como "carros" ou "utilitários",
 * mas está em caminhões): se o primeiro tipo não casar nenhum modelo, tenta o outro.
 */
export function fipeVehicleTypes(category: ListingCategory | null): FipeVehicleType[] {
  if (category === "Carros" || category === "Utilitarios") return [1, 3];
  if (category === "Pesados") return [3, 1];
  // Carros esporadicamente categorizados como "Motos" pela fonte (ex.: Jimny, Grand Vitara, Blazer) tentam tipo 1
  // só se o tipo 2 (primário) não casar nenhum modelo.
  if (category === "Motos") return [2, 1];
  return [];
}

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
