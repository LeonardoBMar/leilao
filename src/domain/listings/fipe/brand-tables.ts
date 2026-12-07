import { normalizePlaceName } from "../place";

/** Grafias de marca das fontes que a FIPE escreve por extenso (além de `BRAND_ALIASES`). Chaves normalizadas. */
export const FIPE_BRAND_NAMES: Readonly<Record<string, string>> = {
  CHEV: "CHEVROLET",
  CHECROLET: "CHEVROLET",
  "M.BENZ": "MERCEDES BENZ",
  "M. BENZ": "MERCEDES BENZ",
  MBENZ: "MERCEDES BENZ",
  "M BENZ": "MERCEDES BENZ",
  MB: "MERCEDES BENZ",
  MMC: "MITSUBISHI",
  LR: "LAND ROVER",
  CAOACHERY: "CAOA CHERY",
  JTZ: "HAOJUE",
  HAOJIAN: "AVELLOZ",
  JINCHENG: "AVELLOZ",
  JIALING: "TRAXX",
  JTA: "SUZUKI",
  MPOLO: "MARCOPOLO",
  "H.DAVIDSON": "HARLEY DAVIDSON",
  HD: "HARLEY DAVIDSON",
  RENALT: "RENAULT",
  RE: "ROYAL ENFIELD",
};

/** Importadoras que comercializam mais de uma marca da FIPE (ex.: JTZ importa Haojue e Kymco). */
export const MULTI_FIPE_BRAND_NAMES: Readonly<Record<string, readonly string[]>> = {
  JTZ: ["HAOJUE", "KYMCO"],
};

/** Modelos inequívocos (fabricante único) quando a fonte grava o modelo no campo `brand`. */
export const BRAND_BY_MODEL: Readonly<Record<string, string>> = {
  HB20: "HYUNDAI",
  HILUX: "TOYOTA",
  CORSA: "CHEVROLET",
  MONTANA: "CHEVROLET",
  SPIN: "CHEVROLET",
  ASTRA: "CHEVROLET",
  PALIO: "FIAT",
  TIPO: "FIAT",
  DUCATO: "FIAT",
  PICANTO: "KIA",
  JETTA: "VOLKSWAGEN",
  GOLF: "VOLKSWAGEN",
  SANTANA: "VOLKSWAGEN",
  AMAROK: "VOLKSWAGEN",
  MEGANE: "RENAULT",
  FIESTA: "FORD",
  "F 350": "FORD",
  SPRINTER: "MERCEDES BENZ",
  KYRON: "SSANGYONG",
};

/** Palavras genéricas que nunca devem casar com marca FIPE na busca por palavra ("MOTO" ≠ "MOTO GUZZI"). */
export const GENERIC_BRAND_WORDS = new Set([
  "MOTO",
  "CARRO",
  "VEICULO",
  "CAMINHAO",
  "ONIBUS",
  "TRATOR",
  "AUTO",
  "MOTOR",
  "MOTORS",
]);

/** Prefixos que algumas fontes colocam no campo marca antes do nome real da montadora. */
export const BRAND_PREFIX_PATTERN =
  /^(?:(?:I|IMP)[./\\]\s*|MOTO\s+|QUADRICICLO\s+|DE\s+BOMBEIRO\s+|AMBULANCIA\s+|BAIXADO\s+|CAVALINHO\s+|MELOSA\s+|ODONTOLOGICO\s+)/;

/** Marcas-envelope de leiloeiros quando a marca real veio no início ou fim do campo `model`. */
export const WRAPPER_BRANDS = new Set([
  "I",
  "I\\",
  "IMP",
  "IMP.",
  "MARCA",
  "MODELO:",
  "MOTO",
  "MOTOCICLO",
  "AMBULANCIA",
  "BAIXADO",
  "CARRO",
  "01",
  "H",
  "C",
  "VTE",
  "VTP",
  "VTNE",
]);

/** Palavras/marcas que identificam bens fora da tabela FIPE (reboques, implementos, agrícolas, linha amarela). */
const OUT_OF_FIPE_BRANDS = new Set([
  "FACCHINI",
  "RANDON",
  "GUERRA",
  "LIBRELATO",
  "NOMA",
  "SCHIFFER",
  "ALFASTEEL",
  "GOTTI",
  "ESTRADA",
  "RODOFORT",
  "RODOKINHO",
  "BONDAN",
  "TRIELHT",
  "REBOCAR",
  "SR",
  "R",
  "REB",
  "NEW HOLLAND",
  "HOLLAND",
  "MASSEY FERGUSON",
  "VALTRA",
  "JOHN DEERE",
  "CATERPILLAR",
  "STARA",
  "BALDAN",
  "CASE",
  "CASEIH",
  "KUNH",
  "NOGUEIRA",
  "PUMA 205",
  "ARTESANAL",
  "CICLOMOTOR",
  "QUADRICICLO",
  "ATV",
  "CAN AM",
  "BICICLETA",
  "SCOOTER",
  "CHARMING",
  "BASHAN",
  "LUOJIA",
  "LONCIN",
  "XINLING",
  "MOTTU",
  "AMAZON",
  "SOUSA",
  "LX",
  "JBC",
  "WANHU",
  "RATO/BRAVAX",
  "SULMACRO",
  "FASPIDER",
  "HYOSUNG",
  "WILLYS OVERLAND",
  "S",
]);

const OUT_OF_FIPE_KEYWORDS =
  /\b(?:TRATOR|COLHEITADEIRA|COLHEITADERIA|PLATAFORMA DE CORTE|PULVERIZADOR|PLANTADEIRA|MOTONIVELADORA|ESCAVADEIRA|RETROESCAVADEIRA|MINI CARREGADEIRA|PA CARREGADEIRA|EMPILHADEIRA|PLAINA AGRICOLA|GRADE NIVELADORA|GRADE ARADORA|ENSILADEIRA|APLICADOR|SEMI REBOQUE|REBOQUE|CARRETA|DOLLY|DOLLIE|QUADRICICLO|CICLOMOTOR|ARTESANAL|BICICLETA MOTORIZADA|RANGER 3000)\b/;

/** Ônibus urbanos/rodoviários encarroçados não tabelados na FIPE (que só cobre micro-ônibus Volare). */
const OUT_OF_FIPE_BUS_PATTERN =
  /\b(?:MPOLO (?:SENIOR|TORINO|PARADISO|FRATELLO)|MASCA (?:GRAN|ROMA)|INDUSCAR (?:FOZ|APACHE|MIL)|BUSSCAR|COMIL VERSATILE|NEOBUS|O 400|O 371|OF 1318|OF 1519|B10M)\b/;

/**
 * Indica se o bem é reconhecidamente fora da tabela FIPE (reboque, implemento, máquina agrícola, linha amarela,
 * ônibus encarroçado não tabelado, ciclomotor/marca sem FIPE).
 */
export function isOutOfFipeVehicle(brand: string, model: string | null): boolean {
  const normalizedBrand = normalizePlaceName(brand);
  if (OUT_OF_FIPE_BRANDS.has(normalizedBrand)) return true;
  if (OUT_OF_FIPE_KEYWORDS.test(normalizedBrand)) return true;
  if (model !== null) {
    const normalizedModel = normalizePlaceName(model);
    if (OUT_OF_FIPE_KEYWORDS.test(normalizedModel)) return true;
    if (OUT_OF_FIPE_BUS_PATTERN.test(normalizedModel)) return true;
  }
  return false;
}
