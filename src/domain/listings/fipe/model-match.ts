import { normalizePlaceName } from "../place";
import { baseModelOf } from "../vehicle-key";
import {
  contradicts,
  EMPTY_MODEL_PATTERN,
  familySuffix,
  isNumber,
  looseTokens,
  normalizeCandidateLabel,
  normalizeModelForFipe,
  versionTokens,
} from "./model-tokens";
import type { FipeModelChoice, FipeOption } from "./types";

/**
 * Mais versões empatadas que isto: o modelo do anúncio não diz quase nada. Até aqui, a família só vale se as versões
 * custarem quase o mesmo (`MAX_FAMILY_SPREAD`), então o limite é só contra o anúncio de uma palavra só.
 */
export const MAX_FAMILY_CANDIDATES = 30;

type Scored = { code: string; score: number };

/** Prefixos que a fonte põe e a FIPE escreve depois ("NOVO GOL" é "Gol (novo)"). */
const LEADING_NOISE = new Set(["NOVO", "NOVA"]);

/** Palavras genéricas de carroceria/acabamento que não servem sozinhas como âncora reversa na FIPE. */
const GENERIC_MODEL_WORDS = new Set([
  "SEDAN",
  "HATCH",
  "SPORT",
  "TURBO",
  "SUPER",
  "CLASSIC",
  "CROSS",
  "LIGHT",
  "FURGAO",
  "CABINE",
  "DUPLA",
  "SIMPLES",
  "DIESEL",
  "GASOLINA",
  "MANUAL",
  "AUTOMATICO",
  "STREET",
  "MODELO",
  "CARGA",
  "CHASSI",
  "VAN",
  "TRUCK",
  "PICKUP",
  "COMFORT",
  "PRIME",
  "EXTRA",
  "ATIVO",
  "FLEX",
  "PLUS",
  "BLACK",
  "WHITE",
]);

/**
 * Escolhe as versões da FIPE para o modelo do anúncio. Candidatas: mesmo modelo base (`baseModelOf`, a regra das
 * estimativas; "CG150" casa com "CG 150"). Fora as que contradizem a cilindrada. Pontua os outros sinais do título
 * (cilindrada, acabamento, câmbio, portas) e fica com a de maior nota; empate vira família. Sem nenhuma candidata,
 * uma segunda leitura mais solta (`looseCandidates`) cobre a ordem trocada e as letras coladas no número.
 */
export function chooseFipeModels(model: string | null, candidates: readonly FipeOption[]): FipeModelChoice {
  if (model === null) return { kind: "none", reason: "no_model" };
  const normalizedModel = normalizeModelForFipe(model);
  if (EMPTY_MODEL_PATTERN.test(normalizedModel)) return { kind: "none", reason: "no_model" };
  const base = baseModelOf(normalizedModel);
  if (base === null) return { kind: "none", reason: "no_model" };
  const listingWords = normalizedModel.split(/\s+/).slice(base.words);

  let scored: Scored[] = [];
  for (const candidate of candidates) {
    const normalizedLabel = normalizeCandidateLabel(candidate.label);
    const candidateBase = baseModelOf(normalizedLabel);
    if (candidateBase === null) continue;
    const suffix = familySuffix(base.name, candidateBase.name);
    if (suffix === null) continue;
    const signals = versionTokens([...(suffix === "" ? [] : [suffix]), ...listingWords]);
    const labelTokens = new Set(versionTokens(normalizedLabel.split(/[^A-Z0-9.]+/).slice(candidateBase.words)));
    if (contradicts(signals, labelTokens)) continue;
    scored.push({ code: candidate.code, score: new Set(signals.filter((token) => labelTokens.has(token))).size });
  }
  if (scored.length === 0) scored = looseCandidates(normalizedModel, candidates);

  if (scored.length === 0) return { kind: "none", reason: "no_candidates" };
  const best = Math.max(...scored.map((item) => item.score));
  const top = scored.filter((item) => item.score === best);
  const [only] = top;
  if (top.length === 1 && only) return { kind: "version", code: only.code };
  if (top.length > MAX_FAMILY_CANDIDATES) return { kind: "none", reason: "too_many" };
  return { kind: "family", codes: top.map((item) => item.code) };
}

function findLooseAnchor(labelBase: string, listing: readonly string[], sharesNumber: boolean): string | null {
  const [listingBase] = listing;
  if (listingBase === undefined) return null;
  if (isNumber(listingBase) && listingBase === labelBase) return labelBase;
  if (listing.includes(labelBase) && !isNumber(labelBase) && (labelBase.length > 1 || sharesNumber)) {
    return labelBase;
  }
  return null;
}

function hasNumericLetterPair(label: readonly string[], listing: readonly string[]): boolean {
  const [listingBase, listingSecond] = listing;
  if (listingBase === undefined || listingSecond === undefined) return false;
  if (!isNumber(listingBase) || !/^[A-Z]$/.test(listingSecond)) return false;
  return label.some((token, index) => token === listingBase && label[index + 1] === listingSecond);
}

function matchesReverseLoose(
  listing: readonly string[],
  labelSet: ReadonlySet<string>,
  sharesNumber: boolean,
): boolean {
  const [listingBase = ""] = listing;
  if (isNumber(listingBase) || !labelSet.has(listingBase)) return false;
  const sharesWord = listing.some(
    (token) => token !== listingBase && token.length > 1 && !isNumber(token) && labelSet.has(token),
  );
  const distinctiveSubmodel = listingBase.length >= 5 && !GENERIC_MODEL_WORDS.has(listingBase);
  return sharesNumber || (sharesWord && listingBase.length > 1) || distinctiveSubmodel;
}

function scoreLooseCandidate(candidate: FipeOption, listing: readonly string[]): Scored | null {
  const [listingBase] = listing;
  if (listingBase === undefined) return null;
  const label = looseTokens(normalizeCandidateLabel(candidate.label).split(/[^A-Z0-9.]+/));
  const [labelBase] = label;
  if (labelBase === undefined) return null;

  const labelSet = new Set(label);
  const sharesNumber = listing.some((token) => isNumber(token) && labelSet.has(token));
  const anchor = findLooseAnchor(labelBase, listing, sharesNumber);
  const reverse = anchor === null && matchesReverseLoose(listing, labelSet, sharesNumber);
  if (anchor === null && !reverse && !hasNumericLetterPair(label, listing)) return null;

  // Usa `listing` completo na checagem de contradição: "320I PG51" já bateu "320" com "320iA" e "51" não contradiz.
  if (contradicts(listing, labelSet)) return null;
  const signals = listing.filter((token) => token !== (anchor ?? listingBase));
  return { code: candidate.code, score: new Set(signals.filter((token) => labelSet.has(token))).size };
}

/**
 * Segunda leitura, só quando a primeira não achou candidata. Palavras separadas nas letras coladas ao número
 * ("207PASSION" → 207 PASSION, "CB250F" → CB 250 F) e o modelo em qualquer posição: o da FIPE entre as palavras do
 * anúncio ("YBR" em "FACTOR YBR125 K"), ambos começando pelo mesmo número ("207" em "207PASSION" e "207 Sedan"),
 * código número+letra consecutivo ("50Q" em "XY 50-Q"), ou o do anúncio entre as da FIPE ("FAZER" em "YS 250 FAZER",
 * "OROCH" em "DUSTER OROCH", "BLAZER" em "S10 Blazer").
 */
function looseCandidates(model: string, candidates: readonly FipeOption[]): Scored[] {
  const words = normalizePlaceName(model).split(/\s+/);
  const listing = looseTokens(LEADING_NOISE.has(words[0] ?? "") ? words.slice(1) : words);
  if (listing[0] === undefined) return [];

  const scored: Scored[] = [];
  for (const candidate of candidates) {
    const entry = scoreLooseCandidate(candidate, listing);
    if (entry) scored.push(entry);
  }
  return scored;
}
