import { normalizeNotes } from "@/domain/listings/condition";
import type { ListingCategory } from "@/domain/listings/types";

import { splitDetranVehicle } from "../shared/detran-vehicle";
import { parseYear } from "../shared/extract";
import { categoryOfVehicle, isKnownVehicleBrand } from "../shared/vehicle-category";
import type { LanceCertoCard } from "./discover";

const VEHICLE_WORD =
  /\b(?:VEICULO|CARRO|AUTOMOVEL|MOTO|MOTOCICLETA|MOTONETA|CICLOMOTOR|CAMINHONETE|CAMIONETA|CAMINHAO|ONIBUS|SUCATA)\b/;
const MOTO_WORD = /\b(?:MOTO|MOTOCICLETA|MOTONETA|CICLOMOTOR)\b/;
const HEAVY_WORD = /\b(?:CAMINHAO|ONIBUS|MICRO-?ONIBUS|CAVALO MECANICO)\b/;
const MACHINE_WORD = /\b(?:TRATOR|RETRO|ESCAVADEIRA|ENSILADEIRA|MAQUINA|REBOQUE|CARROCA|IMPLEMENTO)/;
const YEAR_PAIRS = /\b(?:19|20)\d{2}\s*\/\s*(?:19|20)\d{2}\b/g;
/** Marcas fora da lista comum que aparecem nos leilões de órgão público. */
const EXTRA_BRANDS = new Set(["VOLVO", "AGRALE", "MARCOPOLO", "CAOA", "LIFAN", "JINCHENG", "HAOJIN"]);
const COLOR =
  /\b(BRANC[AO]|PRET[AO]|PRATA|VERMELH[AO]|AZUL|CINZA|VERDE|AMAREL[AO]|BEGE|MARROM|DOURAD[AO]|LARANJA|ROX[AO]|VINHO|FANTASIA|ROSA|GRENA)\b/;
const TRAILING_COLOR = new RegExp(`\\s+${COLOR.source}.*$`);
/** Barras que não são de marca/modelo: "S/REGISTRO", "S/INFO", "ALCOOL/GASOL". */
const OTHER_SLASHES = /\bS\/\s?(?:REGISTRO|INFO|PLACA)\b|\b(?:ALCO(?:OL)?|GASOL(?:INA)?|ETANOL|FLEX|DIESEL)\/[A-Z]+/g;
const BRAND_MODEL = /(?:^|[\s,|])((?:(?:I|IMP)\/\s?)?[A-Z][A-Z.]*(?:-[A-Z]+)?\/\s?[A-Z0-9][^,\t\r\n|]*)/g;

type VehicleToken = { name: string; brand: string | null; model: string | null; known: boolean };

/** Cartão de lote de veículo: não é imóvel e a descrição tem marca/modelo de veículo. */
export function isLanceCertoVehicleCard(card: LanceCertoCard): boolean {
  if (/^IM[ÓO]VE/i.test(card.category)) return false;
  return isLanceCertoVehicle(card.description);
}

/**
 * Lote de um veículo só: marca/modelo no formato do registro ("VW/GOL SPECIAL", "I/SSANGYONG ACTYON") com marca
 * conhecida ou o tipo do veículo no texto, ou o texto livre das prefeituras ("GOL TL MCV, ANO 2018, COR BRANCA, PLACA
 * …"). Lote com vários veículos ("ITEM 2", "03 SUCATAS", dois pares de anos), máquinas, reboques e materiais ficam de
 * fora.
 */
export function isLanceCertoVehicle(description: string): boolean {
  const text = normalizeNotes(description);
  if (/\bITEM\s*0?2\b|\b0?[2-9]\s+(?:SUCATAS|VEICULOS|MOTOS)\b/.test(text)) return false;
  if ((text.match(YEAR_PAIRS) ?? []).length > 1) return false;
  const vehicle = vehicleToken(text);
  if (vehicle === null) return false;
  return vehicle.known || VEHICLE_WORD.test(text);
}

export type LanceCertoVehicle = {
  /** Marca e modelo como o lote escreve ("VW/GOL SPECIAL"). */
  name: string | null;
  brand: string | null;
  model: string | null;
  manufactureYear: number | null;
  modelYear: number | null;
  color: string | null;
  category: ListingCategory | null;
};

/**
 * Descrição já limpa: "VEÍCULO, HONDA/CG 125 TITAN, VERMELHA, 1996/1996" (Detran-RN), "PE, HONDA/XR 250 TORNADO,
 * Motocicleta, 2005, 2005, PRETA, CONSERVADO, …" (PRF) ou texto livre com a marca/modelo.
 */
export function parseLanceCertoDescription(description: string, notes: string | null): LanceCertoVehicle {
  const text = normalizeNotes(description);
  const token = vehicleToken(text);
  const pair =
    /\b((?:19|20)\d{2})\s*\/\s*((?:19|20)\d{2})\b/.exec(text) ??
    /,\s*((?:19|20)\d{2}),\s*((?:19|20)\d{2})\b/.exec(text);
  const single = /\bANO\s*:?\s*((?:19|20)\d{2})\b/.exec(text)?.[1];
  const salvage = /\bSUCATA\b/.test(`${text} ${normalizeNotes(notes ?? "")}`);
  return {
    name: token?.name ?? null,
    brand: token?.brand ?? null,
    model: token?.model ?? null,
    manufactureYear: parseYear(pair?.[1] ?? single),
    modelYear: parseYear(pair?.[2] ?? single),
    color: COLOR.exec(text)?.[1] ?? null,
    category: token ? categoryOf(text, token, salvage) : null,
  };
}

/**
 * Marca e modelo do lote: o primeiro "MARCA/MODELO" do texto ou, no texto livre com "ANO 2018", o trecho antes da
 * primeira vírgula ("FIAT UNO MILLE WAY ECON", "SUCATA DE UNO MILLE FIRE FLEX"), com a marca só se for conhecida.
 */
function vehicleToken(text: string): VehicleToken | null {
  const clean = text.replace(OTHER_SLASHES, " ");
  for (const [, token = ""] of clean.matchAll(BRAND_MODEL)) {
    const name = modelName(token);
    if (!name) continue;
    const split = splitDetranVehicle(name);
    if (split.brand === null || split.model === null) continue;
    const known = isKnownVehicleBrand(split.brand) || EXTRA_BRANDS.has(split.brand);
    return { name, ...split, known };
  }
  if (!/\bANO\s*:?\s*(?:19|20)\d{2}\b/.test(clean) || MACHINE_WORD.test(clean)) return null;
  const name = modelName(
    (clean.split(",")[0] ?? "")
      .replace(/^SUCATA\s+(?:DE\s+)?/, "")
      .replace(/^(?:MOTO|ONIBUS|CAMINHAO(?:\s+TANQUE)?|AMBULANCIA|VEICULO)\s+/, "")
      .replace(/\s+ANO\b.*$/, ""),
  );
  if (!name) return null;
  const [first = "", ...rest] = name.split(" ");
  const known = isKnownVehicleBrand(first) || EXTRA_BRANDS.has(first);
  return known
    ? { name, brand: first, model: rest.join(" ") || null, known: true }
    : { name, brand: null, model: name, known: true };
}

/** "FIAT/TORO ENDUR AT9 4X4 - MOTOR DESMONTADO" → "FIAT/TORO ENDUR AT9 4X4"; sem anos e cor no fim. */
function modelName(token: string): string {
  return (token.split(/\s+-\s+/)[0] ?? "")
    .replace(/\s+(?:19|20)\d{2}\s*\/.*$/, "")
    .replace(/\s+(?:NA\s+)?COR\b.*$/, "")
    .replace(TRAILING_COLOR, "")
    .replace(/\/\s+/, "/")
    .replace(/[.\s]+$/, "")
    .trim();
}

function categoryOf(
  text: string,
  token: { brand: string | null; model: string | null },
  salvage: boolean,
): ListingCategory | null {
  if (salvage) return "Sucatas";
  if (HEAVY_WORD.test(text)) return "Pesados";
  if (MOTO_WORD.test(text)) return "Motos";
  return categoryOfVehicle(token.brand, token.model);
}
