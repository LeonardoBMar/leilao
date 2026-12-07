import { type Cents, cents } from "../../money";
import { fuelOf } from "../criteria";
import { percentile } from "../estimates";
import { normalizePlaceName } from "../place";
import { fipeVehicleTypes } from "./tables";
import type { FipeMatch, FipeModelChoice, FipeValue, FipeVehicle, FipeVehicleIdentity } from "./types";

/** Família só vale se as versões forem parecidas: P75 ÷ P25 até 1,35 (Gol 1.0 e Gol GTi não viram um número só). */
const MAX_FAMILY_SPREAD = 1.35;

export function settleFipeValue(choice: FipeModelChoice, values: ReadonlyMap<string, FipeValue>): FipeMatch | null {
  if (choice.kind === "none") return null;
  if (choice.kind === "version") {
    const found = values.get(choice.code);
    return found && found.value > 0 ? { origin: "fipe_version", value: found.value, fipeCode: found.fipeCode } : null;
  }
  const known = choice.codes
    .map((code) => values.get(code)?.value)
    .filter((value): value is Cents => value !== undefined && value > 0)
    .sort((a, b) => a - b);
  // Faltou o valor de alguma versão: a mediana sairia de um grupo diferente do escolhido.
  if (known.length === 0 || known.length < choice.codes.length) return null;
  const low = percentile(known, 0.25);
  const high = percentile(known, 0.75);
  if (low <= 0 || high / low > MAX_FAMILY_SPREAD) return null;
  return { origin: "fipe_family", value: cents(Math.round(percentile(known, 0.5) / 100) * 100), fipeCode: null };
}

/**
 * Versão da regra de escolha (D-49). Suba sempre que `chooseFipeModels`, `matchFipeBrand`, os tipos ou os combustíveis
 * mudarem, e diga em `MATCHER_CHANGES` o que a versão nova pode mudar: as correlações automáticas afetadas são refeitas
 * e os anúncios ligados a elas, recalculados.
 */
export const MATCHER_VERSION = 7;

/**
 * O que cada versão da regra muda (D-53). `all`: a escolha de quem já casou pode mudar, e todas as automáticas de
 * versão anterior são refeitas. `unmatched`: a regra só amplia a busca, e só as sem casamento (`none`) são refeitas;
 * as que casaram ficam como estão (sairiam iguais).
 */
export const MATCHER_CHANGES: Readonly<Record<number, "all" | "unmatched">> = {
  1: "all",
  // Catálogo do dataset (D-51): marca pelo nome e versão pelo código FIPE.
  2: "all",
  // Segunda leitura solta (ordem trocada, letras coladas, "NOVO") e famílias de até 30 versões (D-53).
  3: "unmatched",
  // Marcas "GMC" (Chevrolet) e "VOLKSWAGEM" (BRAND_ALIASES), que ficavam sem marca na FIPE.
  4: "unmatched",
  // Segunda leitura aceita o modelo do anúncio entre as palavras da FIPE com outra palavra em comum, sem número.
  5: "unmatched",
  // Combustíveis elétrico/híbrido (4 e 6), fallback multi-tipo e multi-marca, desembrulho de prefixos/marcas-envelope,
  // âncora numérica e submodelos na segunda leitura, correção de "16VH"/"13P" e separação de divergências reais.
  6: "unmatched",
  // Desembrulho de modelo no campo marca, marca no fim do modelo (VTE/VTP/VTNE/CG), JTZ→Kymco, Motos→Carros fallback,
  // abreviações adicionais e classificação de ônibus encarroçados fora da FIPE.
  7: "unmatched",
};

/** Correlação automática anterior a esta versão é refeita, qualquer que seja o tipo: a última versão `all`. */
export function rematchAllBelow(): number {
  return Math.max(
    0,
    ...Object.entries(MATCHER_CHANGES).flatMap(([version, change]) => (change === "all" ? [Number(version)] : [])),
  );
}

/**
 * Chave da correlação (D-49): o veículo como a fonte escreve, normalizado (maiúsculas, sem acento, espaços simples).
 * Anúncios com a mesma chave recebem a mesma escolha de versão. Nula quando não há o que casar.
 */
export function fipeVehicleIdentity(vehicle: FipeVehicle): FipeVehicleIdentity | null {
  const { brand, model, modelYear, fuel, category } = vehicle;
  if (brand === null || modelYear === null || category === null || fipeVehicleTypes(category).length === 0) {
    return null;
  }
  const identity = {
    brand: normalizePlaceName(brand),
    model: model === null ? null : normalizePlaceName(model) || null,
    modelYear,
    fuel: fuelOf(fuel),
    category,
  };
  if (identity.brand === "") return null;
  const key = [identity.brand, identity.model ?? "", modelYear, identity.fuel ?? "", category].join("|");
  return { key, ...identity };
}

/** Correlação automática de regra antiga é refeita; a manual nunca. */
export function needsRematch(match: {
  origin: "auto" | "manual";
  matcherVersion: number;
  kind: "version" | "family" | "none";
}): boolean {
  if (match.origin !== "auto" || match.matcherVersion >= MATCHER_VERSION) return false;
  return match.kind === "none" || match.matcherVersion < rematchAllBelow();
}
