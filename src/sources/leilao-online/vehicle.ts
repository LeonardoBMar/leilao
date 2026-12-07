import { normalizeNotes } from "@/domain/listings/condition";
import { fuelOf } from "@/domain/listings/criteria";
import type { Cents } from "@/domain/money";

import { parsePositiveBRL } from "../shared/coerce";
import { normalizeDetranBrandName } from "../shared/detran-vehicle";
import { nonEmpty, parseYear } from "../shared/extract";

/** Entre o título e as notas o site usa hífen ou travessão: "… DIESEL – FUNCIONANDO – IPVA 2026 OK". */
export const NOTE_SEPARATOR = /\s+[-–]\s+/;

/** Tipo do veículo antes da marca ("CAMINHÃO PIPA M. BENZ/LK 1513", "MOTO JTZ/DK160"): não é marca. */
const VEHICLE_TYPE =
  /^(?:CAMINH[AÃ]O|CAMINHONETE|MOTO(?:CICLETA)?|[OÔ]NIBUS|MICRO[- ]?[OÔ]NIBUS)(?:\s+(?:PIPA|BA[UÚ]|TOCO|TRUCK|TRUCKADO|TRUCADO|GUINCHO|MUNCK|TRATOR|CA[CÇ]AMBA|BASCULANTE|PLATAFORMA|TANQUE))*\s+/i;
/** Prefixo de importado antes da barra ("I/FORD FOCUS", "IMP/VW GOLF"): a marca é a palavra seguinte. */
const IMPORTED = new Set(["I", "IMP"]);

export type LeilaoOnlineVehicle = {
  /** Marca e modelo como o site escreve ("TOYOTA/ETIOS HB X 13L MT"), sem anos e notas. */
  name: string;
  brand: string | null;
  model: string | null;
  manufactureYear: number | null;
  modelYear: number | null;
  color: string | null;
  fuel: string | null;
  mileageKm: number | null;
  marketValue: Cents | null;
};

/**
 * Título do lote: "MARCA/MODELO; fab/modelo; COR; COMBUSTÍVEL[; extras] - NOTA - NOTA…". Notas trazem "APROX. 9.850KM" e
 * "FIPE APROX.: R$ 72.052,00". Moto sem ano de fabricação: "BMW K1200 LT; ANO 2002 - …". Caminhão: "CAMINHÃO VOLVO/…;
 * ANO 2002/2003; COR BRANCA; COMB. DIESEL", às vezes sem a cor ("…; ANO 2014/2015; DIESEL; AUTOMÁTICO").
 */
export function parseLeilaoOnlineTitle(title: string, now: Date): LeilaoOnlineVehicle {
  const [head = ""] = title.split(NOTE_SEPARATOR);
  const parts = head.split(";").map((part) => part.trim());
  const name = parts[0] ?? "";
  const yearsAt = parts.findIndex((part) => /^(?:ANO\s+)?\d{4}(?:\/\d{4})?$/i.test(part));
  const years = yearsAt < 0 ? [] : (parts[yearsAt]?.replace(/^ANO\s+/i, "").split("/") ?? []);
  const notes = normalizeNotes(title);
  const mileage = /\bAPROX\.?\s*([\d.]+)\s*KM\b/.exec(notes)?.[1];
  const fipe = /\bFIPE APROX\.?:?\s*R\$\s*([\d.]+,\d{2})/.exec(notes)?.[1];
  const maxYear = now.getUTCFullYear() + 1;
  return {
    name,
    ...splitBrandModel(name),
    manufactureYear: parseYear(years[0], maxYear),
    modelYear: parseYear(years[1] ?? years[0], maxYear),
    ...colorAndFuel(yearsAt < 0 ? [] : parts.slice(yearsAt + 1)),
    mileageKm: mileage ? Number(mileage.replace(/\./g, "")) : null,
    marketValue: fipe ? parsePositiveBRL(fipe) : null,
  };
}

/**
 * Cor e combustível depois do ano. Com rótulo ("COR BRANCA", "COMB. DIESEL") vale o rótulo; sem, a cor vem antes do
 * combustível, e uma parte que já é combustível ("DIESEL") encerra a busca pela cor. Extras ("AUTOMÁTICO") ficam fora.
 */
function colorAndFuel(parts: readonly string[]): { color: string | null; fuel: string | null } {
  let color: string | null = null;
  let fuel: string | null = null;
  for (const part of parts) {
    const labeledColor = /^COR\s+(.+)$/i.exec(part)?.[1];
    const labeledFuel = /^COMB\.?\s+(.+)$/i.exec(part)?.[1];
    if (labeledColor) color ??= labeledColor;
    else if (labeledFuel) fuel ??= labeledFuel;
    else if (fuel === null && fuelOf(part) !== null) fuel = part;
    // Cor sem rótulo é só palavra ("PRATA", "AZUL MARINHO"); "C/ CARROCERIA" e "3 EIXOS" são extras.
    else if (fuel === null && color === null && /^\p{L}+(?: \p{L}+)*$/u.test(part)) color = part;
  }
  return { color: color === null ? null : nonEmpty(color), fuel: fuel === null ? null : nonEmpty(fuel) };
}

/** "VW/FOX 1.0" → VW + FOX 1.0; "I/FORD FOCUS 1.6" → FORD + FOCUS 1.6; "FIAT UNO MILLE" → FIAT + UNO MILLE. */
export function splitBrandModel(name: string): { brand: string | null; model: string | null } {
  const clean = name.replace(VEHICLE_TYPE, "").replace(/\s+/g, " ").trim().toUpperCase();
  const slash = clean.indexOf("/");
  const prefix = slash < 0 ? null : clean.slice(0, slash).trim();
  const rest = slash < 0 ? clean : clean.slice(slash + 1).trim();
  if (prefix !== null && !IMPORTED.has(prefix)) {
    return { brand: normalizeDetranBrandName(prefix), model: nonEmpty(rest) };
  }
  // Sem barra (ou depois do prefixo de importado), a marca é a primeira palavra.
  const [first = "", ...others] = rest.split(" ");
  return { brand: normalizeDetranBrandName(first), model: nonEmpty(others.join(" ")) };
}
