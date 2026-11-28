import { isStateCode, STATE_CODES, STATE_NAMES, type StateCode } from "./state-codes";
import { type GroupStats, type GroupSummary, summarize } from "./summary";

/** Estados do mapa da Pesquisa (docs/PLANO-PESQUISA.md §4, D-45). */

export { isStateCode, STATE_CODES, STATE_NAMES, type StateCode };

/** Concentração de fontes num estado, para sinalizar viés geográfico no mapa (D-99). */
export type StateSourceConcentration = {
  sourceCount: number;
  dominantSource: { name: string; share: number } | null;
};

/** Acima desta fatia, o estado fica concentrado em uma fonte e recebe aviso de viés geográfico (D-99). */
export const SINGLE_SOURCE_BIAS_SHARE = 0.85;

export type StateSummary = StateSourceConcentration & { state: StateCode; summary: GroupSummary };

/** Resume a diversidade e a fonte predominante a partir das contagens por fonte de um estado. */
export function computeSourceConcentration(
  sources: readonly { name: string; sales: number }[],
): StateSourceConcentration {
  const positive = sources.filter((source) => source.sales > 0);
  if (positive.length === 0) return { sourceCount: 0, dominantSource: null };
  const total = positive.reduce((sum, source) => sum + source.sales, 0);
  const top = positive.toSorted((a, b) => b.sales - a.sales || a.name.localeCompare(b.name))[0];
  return {
    sourceCount: positive.length,
    dominantSource: top ? { name: top.name, share: top.sales / total } : null,
  };
}

/** Verdadeiro quando o estado tem só 1 fonte ou mais de 85% das vendas vêm da mesma fonte (D-99). */
export function isSingleSourceBiased(concentration: StateSourceConcentration): boolean {
  if (concentration.sourceCount === 0 || concentration.dominantSource === null) return false;
  return concentration.sourceCount === 1 || concentration.dominantSource.share > SINGLE_SOURCE_BIAS_SHARE;
}

/** Aviso transparente quando a amostra do estado está concentrada em uma fonte; `null` quando há diversidade. */
export function sourceBiasNote(concentration: StateSourceConcentration): string | null {
  if (!isSingleSourceBiased(concentration) || concentration.dominantSource === null) return null;
  const { name, share } = concentration.dominantSource;
  if (concentration.sourceCount === 1) return `1 fonte (${name}) — não representa todo o estado`;
  return `${Math.round(share * 100)}% em ${name} (${concentration.sourceCount} fontes) — não representa todo o estado`;
}

/**
 * Os 27 estados com o resumo de cada um. Estado ausente das estatísticas fica `none`; com 1 a 4 vendas, `few` (só a
 * contagem, sem cor).
 */
export function buildStateSummaries(
  byState: Readonly<Partial<Record<StateCode, GroupStats>>>,
  byStateSources: Readonly<Partial<Record<StateCode, readonly { name: string; sales: number }[]>>> = {},
): StateSummary[] {
  return STATE_CODES.map((state) => ({
    state,
    summary: summarize(byState[state]),
    ...computeSourceConcentration(byStateSources[state] ?? []),
  }));
}
