import { normalizePlaceName } from "../place";

/** Abreviações e grafias de Detran/leiloeiro que diferem da tabela FIPE. */
const MODEL_REWRITES: readonly [RegExp, string][] = [
  // "16 V" com espaço vira "16V" antes de `versionTokens` ler "16" como motor 1.6.
  [/\b(8|12|16|20|24)\s+V\b/g, "$1V"],
  [/^CAMINHAO\s+/, ""],
  [/\bFIORIN0\b/g, "FIORINO"],
  [/^FIOR\b/, "FIORINO"],
  [/^KGOO\b/, "KANGOO"],
  [/^MEGANESD\b/, "MEGANE SEDAN"],
  [/^MEGANEGT\b/, "MEGANE GRAND TOUR"],
  [/^ORO\b/, "OROCH"],
  [/^MAR\b/, "MARCH"],
  [/^APOLLO\b/, "APOLO"],
  [/^COROLA\b/, "COROLLA"],
  [/^CCROSS\b/, "COROLLA CROSS"],
  [/^FESTA\b/, "FIESTA"],
  [/^FIESTAS\b/, "FIESTA"],
  [/^VERSALLES\b/, "VERSAILLES"],
  [/^BANDEIRANTE\b/, "BAND"],
  [/^BAN\s+IRANTE\b/, "BAND"],
  [/^R\.?\s*ROVER\b/, "RANGE ROVER"],
  [/^DISC\b/, "DISCOVERY"],
  [/^D\.?\s*REY\b/, "DEL REY"],
  [/^UK2500\b/, "K 2500"],
  [/^GSXR(\d)/, "GSX R $1"],
  [/^VSTROM(\d)/, "V STROM $1"],
  [/^G\.?\s*VITARA\b/, "GRAND VITARA"],
  [/^JIMMY\b/, "JIMNY"],
  [/^3201\b/, "320I"],
  [/^AZ1\b/, "AZ 01"],
  [/^HILUXSW4\b/, "HILUX SW4"],
  [/^PTCRUISER\b/, "PT CRUISER"],
  [/^GCARAVAN\b/, "GRAND CARAVAN"],
  [/^CHEVROLETS10\b/, "S10"],
  [/^PART(?:NET)?\b/, "PARTNER"],
  [/^PATNER\b/, "PARTNER"],
  [/^BERLI\b/, "BERLINGO"],
  [/^BELINGO\b/, "BERLINGO"],
  [/^STRAD\b/, "STRADA"],
  [/^STYLO\b/, "STILO"],
  [/^CROMO\b/, "CRONOS"],
  [/^DUCTAO\b/, "DUCATO"],
  [/^VERA\s+CRUZ\b/, "VERACRUZ"],
  [/^TRAFFIC\b/, "TRAFIC"],
  [/^GLAZ00\w*/, "GLA 200"],
  [/^GLE450\b/, "GLE 450"],
  [/^KYRONM200\w*/, "KYRON"],
  [/^CITYCLASS\s+70C16\b/, "DAILY CHASSI 70C16"],
  [/^FIAT\s+CITYCLASS\s+70C16\b/, "DAILY CHASSI 70C16"],
  [/^420$/, "TRX 420"],
  // Mercedes Sprinter vem como "313CDISTREET F", "311CDISTREETF", "416CDISPRINTERC BAU", "515 CDI SPRINTERM", "310D SPRINTERF", "CDI SPR".
  [/^(\d{3})CDI([A-Z]*)/, "SPRINTER $1 $2"],
  [/^(\d{3})\s+CDI\s+SPRINTER[A-Z]*/, "SPRINTER $1"],
  [/^(\d{3})D\s+SPRINTER[A-Z]*/, "SPRINTER $1"],
  [/^CDI\s+SPR\b/, "SPRINTER"],
];

/** Textos que equivalem a modelo ausente no anúncio ("SEM MODELO", "SEM INFO", frases genéricas de estado). */
export const EMPTY_MODEL_PATTERN = /^(?:SEM MODELO|SEM INFO(?:\s+SEM INFO)?|VEICULO EM FUNCIONAMENTO\b.*)$/;

/** Normaliza abreviações e erros de grafia conhecidos do modelo antes da comparação com a FIPE. */
export function normalizeModelForFipe(model: string): string {
  let text = normalizePlaceName(model);
  for (const [pattern, replacement] of MODEL_REWRITES) {
    text = text.replace(pattern, replacement);
  }
  return text.replace(/\s+/g, " ").trim();
}

/** Normaliza abreviações recorrentes nos rótulos da própria FIPE ("Class.Life" → "CLASSIC LIFE"). */
export function normalizeCandidateLabel(label: string): string {
  return normalizePlaceName(label).replace(/\bCLASS\.?\s*(?=(?:LIFE|SPIRIT|SUPER)\b)/g, "CLASSIC ");
}

const AUTOMATIC = new Set(["AT", "AUT", "AUTOMATICO", "AUTOM", "CVT", "TIPTRONIC", "DUALOGIC", "IMOTION", "DCT"]);
const MANUAL = new Set(["MT", "MEC", "MANUAL"]);

/**
 * Sinais de versão comparáveis entre anúncio e FIPE: cilindrada como "1.6" (de "1.6", "16", "1000", "16SE",
 * "GLI18", "1.4AT", "10MT"), câmbio como AUT ou MEC, e as demais palavras como estão. "16V" (válvulas) fica.
 */
export function versionTokens(words: readonly string[]): string[] {
  return words
    .flatMap((word) => expandWord(word.replace(/^\.+|\.+$/g, "")))
    .map((token) => (AUTOMATIC.has(token) ? "AUT" : MANUAL.has(token) ? "MEC" : token))
    .filter((token) => token !== "");
}

const WORD_EXPANDERS: readonly [RegExp, (match: RegExpExecArray) => string[]][] = [
  [/^(?:1000I?|MIL)$/, () => ["1.0"]],
  // Válvulas seguidas de carroceria ("16VH" = 16V Hatch, "16VS" = 16V Sedan) não são cilindrada 1.6.
  [/^(8|12|16|20|24)V([A-Z]+)$/, ([, valves = "", suffix = ""]) => [`${valves}V`, suffix]],
  // Cilindrada colada nas válvulas: "1016V" é 1.0 16V, "148V" é 1.4 8V.
  [/^(1\d|20)(8|12|16|20|24)V$/, ([, disp = "", valves = ""]) => [displacement(disp), `${valves}V`]],
  [/^(1\d|20)$/, ([, disp = ""]) => [displacement(disp)]],
  [/^(\d\.\d)([A-Z]+)$/, ([, disp = "", suffix = ""]) => [disp, suffix]],
  // Exige 2+ letras ("16SE", "10MT") ou "L" ("20L"): códigos Detran de uma letra ("13P", "13F") não são motor 1.3.
  [/^(1\d|20)([A-Z]{2,}|L)$/, ([, disp = "", suffix = ""]) => [displacement(disp), suffix]],
  [/^([A-Z]{2,})(1\d|20)$/, ([, prefix = "", disp = ""]) => [prefix, displacement(disp)]],
];

function expandWord(word: string): string[] {
  if (/^\d\.\d$/.test(word) || /^\d{1,2}V$/.test(word)) return [word];
  for (const [pattern, expand] of WORD_EXPANDERS) {
    const match = pattern.exec(word);
    if (match) return expand(match);
  }
  return [word];
}

const displacement = (digits: string) => `${digits[0] ?? ""}.${digits[1] ?? ""}`;
const isDisplacement = (token: string) => /^\d\.\d$/.test(token);
/** Cilindrada de moto e números de versão ("125", "160", "250"). */
const isEngineSize = (token: string) => /^\d{2,4}$/.test(token);

/** `versionTokens` e, depois, letras e números colados separados (fora válvulas e cilindrada: "16V", "1.6"). */
export function looseTokens(words: readonly string[]): string[] {
  return versionTokens(words.filter(Boolean)).flatMap((token) =>
    /^\d{1,2}V$/.test(token) || isDisplacement(token)
      ? [token]
      : (token.match(/[A-Z]+|\d+/g) ?? []).filter((part) => part !== ""),
  );
}

export const isNumber = (token: string) => /^\d+$/.test(token) || isDisplacement(token);

/**
 * O resto do nome quando os modelos base casam: "" se iguais (sem contar hífen: "C100" é "C-100"); os dígitos colados
 * quando um é o outro mais um número ("CG150" e "CG" → "150"). `null` se não casam.
 */
export function familySuffix(listingName: string, fipeName: string): string | null {
  const listing = listingName.replaceAll("-", "");
  const fipe = fipeName.replaceAll("-", "");
  if (listing === fipe) return "";
  const [longer, shorter] = listing.length > fipe.length ? [listing, fipe] : [fipe, listing];
  if (!longer.startsWith(shorter)) return null;
  const rest = longer.slice(shorter.length);
  return /^\d+$/.test(rest) ? rest : null;
}

/** O anúncio diz uma cilindrada e a versão da FIPE diz outra. */
export function contradicts(signals: readonly string[], label: ReadonlySet<string>): boolean {
  for (const kind of [isDisplacement, isEngineSize]) {
    const wanted = signals.filter(kind);
    const offered = [...label].filter(kind);
    if (wanted.length > 0 && offered.length > 0 && !wanted.some((token) => label.has(token))) return true;
  }
  return false;
}
