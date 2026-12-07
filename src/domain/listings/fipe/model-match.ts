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
  const [listingBase, listingSecond] = listing;
  if (listingBase === undefined) return [];
  const scored: Scored[] = [];
  for (const candidate of candidates) {
    const label = looseTokens(normalizeCandidateLabel(candidate.label).split(/[^A-Z0-9.]+/));
    const [labelBase] = label;
    if (labelBase === undefined) continue;
    const labelSet = new Set(label);
    const sharesNumber = listing.some((token) => isNumber(token) && labelSet.has(token));
    // Ambos começam pelo mesmo número de modelo ("207" em "207PASSION" / "207HB", "320" em "320I" vs "320iA", "19").
    const sameNumericBase = isNumber(listingBase) && listingBase === labelBase;
    // Código número + letra juntos ("50Q" em "XY 50-Q PHOENIX").
    const numericLetterPair =
      isNumber(listingBase) &&
      listingSecond !== undefined &&
      /^[A-Z]$/.test(listingSecond) &&
      label.some((token, index) => token === listingBase && label[index + 1] === listingSecond);
    // Modelo de uma letra ("C 100", "F-250") só com um número em comum: senão o "F" de "13F" vira F-250.
    const anchor = sameNumericBase
      ? labelBase
      : listing.includes(labelBase) && !isNumber(labelBase) && (labelBase.length > 1 || sharesNumber)
        ? labelBase
        : null;
    // Ou outra palavra do anúncio além do modelo: "CLASSIC LIFE" em "Corsa Sed Classic Life 1.6".
    const sharesWord = listing.some(
      (token) => token !== listingBase && token.length > 1 && !isNumber(token) && labelSet.has(token),
    );
    // Nome próprio de submodelo ("OROCH", "FIELDER", "BLAZER", "PICASSO", "EVOQUE", "CROSSER") no rótulo da FIPE.
    const distinctiveSubmodel =
      !isNumber(listingBase) && listingBase.length >= 5 && !GENERIC_MODEL_WORDS.has(listingBase);
    const reverse =
      anchor === null &&
      !isNumber(listingBase) &&
      labelSet.has(listingBase) &&
      (sharesNumber || (sharesWord && listingBase.length > 1) || distinctiveSubmodel);
    if (anchor === null && !reverse && !numericLetterPair) continue;
    const signals = listing.filter((token) => token !== (anchor ?? listingBase));
    // Usa `listing` completo na checagem de contradição: "320I PG51" já bateu "320" com "320iA" e "51" não contradiz.
    if (contradicts(listing, labelSet)) continue;
    scored.push({ code: candidate.code, score: new Set(signals.filter((token) => labelSet.has(token))).size });
  }
  return scored;
}
