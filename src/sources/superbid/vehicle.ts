import type { ListingCategory } from "@/domain/listings/types";

import { parseMileageKm } from "../shared/coerce";
import { splitDetranVehicle } from "../shared/detran-vehicle";
import { nonEmpty, parseYear as toYear, plainUpper } from "../shared/extract";
import { categoryOfVehicle, isKnownVehicleBrand } from "../shared/vehicle-category";
import { SUPERBID_CATEGORY_IDS } from "./discover";
import type { SuperbidRaw } from "./schema";

/** Subcategorias de Carros que o vocabulário comum chama de utilitários: picapes, utilitários e furgões, ambulâncias. */
const UTILITY_SUBCATEGORY_IDS: ReadonlySet<number> = new Set([10005, 10009, 10010]);

type Years = { manufactureYear: number | null; modelYear: number | null };

/** O que a descrição informa em linhas rotuladas ("Marca: HONDA", "Ano Fab/Modelo: 2024/2025", "KM: 41.002"). */
type Labeled = {
  brand: string | null;
  model: string | null;
  /** "VW/VOYAGE 1.6L": marca e modelo no formato do registro. */
  vehicle: string | null;
  /** Par de anos de um rótulo ("Ano Fab/Modelo: 2024/2025", "Ano/Modelo: 2008/2008"). */
  yearPair: Years | null;
  /** "Ano: 2021" sozinho: fabricação quando há "Modelo: 2022", senão o ano do modelo. */
  year: number | null;
  /** "Modelo: 2022" (o ano, não o nome do modelo). */
  modelYear: number | null;
  mileageKm: number | null;
  color: string | null;
  fuel: string | null;
};

/**
 * Rótulo e valor; o rótulo pode vir depois de texto na mesma linha ("… 2013/2013 Marca: Land Rover"). "MARCA DO
 * VEÍCULO: FIAT" é a marca, não o veículo: o complemento fica fora do rótulo.
 */
const LABEL =
  /(?:^|\s)(ANO[A-Z ./]*|MARCA|MODELO|VEICULO|QUILOMETRAGEM[A-Z ]*|KM|COR|COMBUSTIVEL)(?: D[OA] VEICULO)?\s*\.?:\s*(.*)$/;

const SIMPLE_LABELED_KEYS: Readonly<Record<string, "brand" | "vehicle" | "color" | "fuel">> = {
  MARCA: "brand",
  VEICULO: "vehicle",
  COR: "color",
  COMBUSTIVEL: "fuel",
};

function applyLabeledField(found: Labeled, label: string, value: string): void {
  if (label.startsWith("ANO")) {
    const years = yearsOf(value);
    if (years.manufactureYear !== null) found.yearPair ??= years;
    else found.year ??= years.modelYear;
    return;
  }
  if (label === "MODELO") {
    const year = /^\d{4}$/.test(value) ? toYear(value) : null;
    if (year !== null) found.modelYear ??= year;
    else found.model ??= value;
    return;
  }
  if (label.startsWith("QUILOMETRAGEM") || label === "KM") {
    found.mileageKm ??= parseMileageKm(value);
    return;
  }
  const key = SIMPLE_LABELED_KEYS[label];
  if (key) found[key] ??= value;
}

function labeledOf(lines: readonly string[]): Labeled {
  const found: Labeled = {
    brand: null,
    model: null,
    vehicle: null,
    yearPair: null,
    year: null,
    modelYear: null,
    mileageKm: null,
    color: null,
    fuel: null,
  };
  // Algumas descrições trazem a ficha numa linha só, separada por "|".
  for (const line of lines.flatMap((item) => item.split("|"))) {
    const match = LABEL.exec(plainUpper(line));
    const label = match?.[1]?.trim();
    // "Marca: IVECO." — pontuação no fim não é parte do valor.
    const value = nonEmpty(match?.[2]?.replace(/[.;,\s]+$/, ""));
    if (!label || value === null) continue;
    applyLabeledField(found, label, value);
  }
  return found;
}

/**
 * Anos do veículo, do mais confiável ao menos: par rotulado; "Ano" e "Modelo" rotulados separados; par do título; ano
 * sozinho (rotulado ou do título), tomado como o do modelo, que é o que a FIPE usa.
 */
function yearsFrom(labeled: Labeled, title: Years): Years {
  if (labeled.yearPair) return labeled.yearPair;
  if (labeled.year !== null && labeled.modelYear !== null)
    return { manufactureYear: labeled.year, modelYear: labeled.modelYear };
  if (title.manufactureYear !== null) return title;
  return { manufactureYear: null, modelYear: labeled.modelYear ?? labeled.year ?? title.modelYear };
}

/** "2024/2025", "2013 2014", "ANO 2014 / MODELO 2015" ou "2019" (ano sozinho fica como o do modelo). */
function yearsOf(text: string): Years {
  const pair =
    /\bANO\b\D{0,4}((?:19|20)\d{2})\D{0,4}\bMODELO\b\D{0,4}((?:19|20)\d{2})\b/.exec(text) ??
    /\b((?:19|20)\d{2})\s*[/ ]\s*((?:19|20)\d{2})\b/.exec(text);
  if (pair) return { manufactureYear: toYear(pair[1]), modelYear: toYear(pair[2]) };
  const single = /\b((?:19|20)\d{2})\b/.exec(text);
  return { manufactureYear: null, modelYear: toYear(single?.[1]) };
}

/** Marcas de duas palavras que o título escreve com espaço. */
const TWO_WORD_BRANDS = [
  "MERCEDES BENZ",
  "LAND ROVER",
  "CAOA CHERY",
  "ROYAL ENFIELD",
  "HARLEY DAVIDSON",
  "ALFA ROMEO",
  "ASTON MARTIN",
  "GREAT WALL",
];

/** Tipo do veículo que alguns títulos trazem antes da marca; ônibus e caminhão são Pesados no vocabulário comum. */
const TYPE_PREFIX =
  /^(VEICULO|AUTOMOVEL|MOTOCICLETA|MOTONETA|CAMINHONETE|CAMIONETA|UTILITARIO|MICRO-?ONIBUS|ONIBUS|CAMINHAO)(?:\s*[,:/]\s*|\s+)/;
const HEAVY_TYPE = /ONIBUS|CAMINHAO/;
/**
 * O que alguns vendedores escrevem antes da marca: "SUCATA PARA PRENSA:", "BAIXADO NO DETRAN NÃO APTO À CIRCULAÇÃO DE"
 * (depois de "VEÍCULO"), "IMP." (importado), "JTA" (a montadora da Suzuki: "JTA SUZUKI EN125") e o "GM" de
 * "GM CHEVROLET/S10".
 */
const LEADING_NOISE = [
  /^PARA PRENSA\s*[:/]?\s*/,
  /^BAIXADO\b.*?\bCIRCULACAO DE\s+/,
  /^IMP\.?\s+/,
  /^JTA\s+(?=SUZUKI\b)/,
  /^GM\s+(?=CHEVROLET\b)/,
];

type TitleParts = { salvage: boolean; heavy: boolean; brand: string | null; model: string | null; years: Years };

/**
 * Título como o leiloeiro escreve: "HONDA HR-V EX HS, 2024/2025, Placa FINAL 3 (SP)", "HYUNDAI IX35 B 2013 2014 PRETA",
 * "VW/VOYAGE 1.6", "Chevrolet - Onix 1.4MT LT 2015/2016", "Veículo Fiat Palio Fire Flex ano/modelo: 2008",
 * "SUCATA DE FIAT MOBI LIKE, 2021/2021", "MICRO-ÔNIBUS IVECO CITYCLASS 70C17 ANO 2014 / MODELO 2014". O veículo é o
 * texto antes do primeiro ano, vírgula ou parêntese; a marca é a primeira palavra (ou as duas, nas marcas acima).
 * Lote de vários itens ("LOTE COM 15 SCOOTERS…") fica sem marca e modelo.
 */
export function parseSuperbidTitle(title: string): TitleParts {
  const { head, salvage, heavy } = stripTitlePrefixes(title);
  const base = { salvage, heavy, years: yearsOf(head) };
  const vehicle = nonEmpty(head.split(/,|\(|\bANO\b|\b(?:19|20)\d{2}\b/)[0]);
  if (vehicle === null || /^LOTE\b/.test(vehicle)) return { ...base, brand: null, model: null };
  return { ...base, ...splitSuperbidVehicle(vehicle) };
}

function stripTitlePrefixes(title: string): { head: string; salvage: boolean; heavy: boolean } {
  let head = plainUpper(title).replace(/\s+/g, " ");
  const salvage = /\bSUCATA\b/.test(head);
  head = head.replace(/^SUCATA( DE| DO)?\s+/, "");
  let type = "";
  // Ruído e tipo podem vir um depois do outro ("VEÍCULO BAIXADO NO DETRAN…", "PARA PRENSA/CAMINHÃO/…").
  for (let pass = 0; pass < 3; pass++) {
    type ||= TYPE_PREFIX.exec(head)?.[1] ?? "";
    head = LEADING_NOISE.reduce((text, noise) => text.replace(noise, ""), head.replace(TYPE_PREFIX, ""));
  }
  return { head, salvage, heavy: HEAVY_TYPE.test(type) };
}

function splitSuperbidVehicle(vehicle: string): { brand: string | null; model: string | null } {
  if (/^\S+\s*\//.test(vehicle)) return splitDetranVehicle(vehicle.replace(/\s*\/\s*/, "/"));
  // "KOMBI - VW", "COURIER 1.6 L - FORD": o modelo antes, a marca depois.
  const brandLast = /^(.+?) - (\S+)$/.exec(vehicle);
  const [, before = "", after = ""] = brandLast ?? [];
  if (isKnownVehicleBrand(after) && !isKnownVehicleBrand(before.split(" ")[0] ?? "")) {
    return { brand: after, model: nonEmpty(before) };
  }
  const dashed = /^(\S+(?: \S+)?) - (.+)$/.exec(vehicle);
  if (dashed) return { brand: nonEmpty(dashed[1]), model: nonEmpty(dashed[2]) };
  const twoWords = TWO_WORD_BRANDS.find((brand) => vehicle === brand || vehicle.startsWith(`${brand} `));
  const brand = twoWords ?? vehicle.split(" ")[0] ?? null;
  // "HONDA HONDA CR-V EXL": a marca repetida não faz parte do modelo.
  const model = vehicle.slice(brand?.length ?? 0).trim();
  const repeated = brand !== null && model.startsWith(`${brand} `) ? model.slice(brand.length) : model;
  return { brand: nonEmpty(brand), model: nonEmpty(repeated) };
}

/** Marca, modelo e anos: campos da API, depois linhas rotuladas da descrição, depois o título. */
export function superbidVehicleOf(raw: SuperbidRaw) {
  const labeled = labeledOf(raw.description);
  const fromVehicle = labeled.vehicle === null ? null : splitDetranVehicle(labeled.vehicle.replace(/\s*\/\s*/, "/"));
  const title = parseSuperbidTitle(raw.title);
  const years = yearsFrom(labeled, title.years);
  return {
    salvage: title.salvage || /\bSUCATA\b/.test(plainUpper(raw.subcategory ?? "")),
    heavy: title.heavy,
    brand: brandOf(upper(raw.brand) ?? labeled.brand ?? fromVehicle?.brand ?? title.brand),
    model: upper(raw.model) ?? labeled.model ?? fromVehicle?.model ?? title.model,
    years,
    mileageKm: labeled.mileageKm,
    color: labeled.color,
    fuel: labeled.fuel,
  };
}

/** "GM/CHEVROLET", "I/GM", "IMP/HONDA": o prefixo da montadora ou de importado não é a marca. */
function brandOf(brand: string | null): string | null {
  return brand === null ? null : (/^(?:GM|I|IMP\.?)\s*\/\s*(.+)$/.exec(brand)?.[1] ?? brand);
}

export function superbidCategoryOf(
  raw: SuperbidRaw,
  vehicle: { salvage: boolean; heavy: boolean; brand: string | null; model: string | null },
): ListingCategory | null {
  if (vehicle.salvage) return "Sucatas";
  if (vehicle.heavy) return "Pesados";
  if (raw.categoryId === SUPERBID_CATEGORY_IDS.motorcycles) return "Motos";
  if (raw.categoryId !== SUPERBID_CATEGORY_IDS.cars) return null;
  // Alguns vendedores publicam motos em "Carros > Hatches" ("HONDA/CG 150 TITAN KS", "YAMAHA/YBR 125K").
  if (categoryOfVehicle(vehicle.brand, vehicle.model) === "Motos") return "Motos";
  return raw.subcategoryId !== null && UTILITY_SUBCATEGORY_IDS.has(raw.subcategoryId) ? "Utilitarios" : "Carros";
}

function upper(text: string | null): string | null {
  return text === null ? null : nonEmpty(plainUpper(text));
}
