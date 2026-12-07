import { splitBrandModel } from "@/domain/listings/place";

import { parseTwoDigitYear } from "../shared/coerce";
import { nonEmpty } from "../shared/extract";

export type FreitasCardVehicle = {
  brand: string | null;
  model: string | null;
  modelYear: number | null;
  manufactureYear: number | null;
  fuel: string | null;
  color: string | null;
};

/**
 * "I/BYD DOLPHIN MINI GS EV, 24/25, PLACA: E__-___2, ELETR/FONTE EXT, PRETA". "I/" marca importado. Máquina sem placa
 * traz um ano só, com 4 dígitos ("TRATOR JOHN DEERE 6170M, 2020 , DIESEL, VERDE").
 */
export function freitasVehicleOf(description: string, now: Date): FreitasCardVehicle {
  const parts = description.split(",").map((part) => part.trim());
  const name = (parts[0] ?? "").replace(/^I\//i, "");
  const { brand, model } = name.includes("/")
    ? splitBrandModel(name)
    : { brand: name.split(" ")[0] || null, model: name.split(" ").slice(1).join(" ") || null };
  const yearsAt = parts.findIndex((part) => /^(?:\d{2}|\d{4})(?:\/(?:\d{2}|\d{4}))?$/.test(part));
  const [made, modelYear = made] = yearsAt < 0 ? [] : (parts[yearsAt]?.split("/") ?? []);
  const plateAt = parts.findIndex((part) => /^PLACA\b/i.test(part));
  // Combustível e cor vêm depois da placa ou, sem placa, depois do ano.
  const after = plateAt >= 0 ? plateAt : yearsAt;
  const rest = after < 0 ? [] : parts.slice(after + 1);
  return {
    brand,
    model,
    modelYear: parseTwoDigitYear(modelYear, now),
    manufactureYear: parseTwoDigitYear(made, now),
    fuel: nonEmpty(rest[0] ?? ""),
    color: nonEmpty(rest[1] ?? ""),
  };
}

export function freitasTitleOf(pageTitle: string | null, vehicle: FreitasCardVehicle): string {
  if (pageTitle) return pageTitle;
  const name = [vehicle.brand, vehicle.model].filter(Boolean).join(" ");
  return [name, vehicle.modelYear].filter(Boolean).join(" ") || "Lote sem descrição";
}
