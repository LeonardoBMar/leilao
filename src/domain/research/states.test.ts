import { describe, expect, it } from "vitest";

import { stateCode } from "../listings/place";
import {
  buildStateSummaries,
  computeSourceConcentration,
  isSingleSourceBiased,
  isStateCode,
  sourceBiasNote,
  STATE_CODES,
  STATE_NAMES,
} from "./states";

describe("STATE_CODES", () => {
  it("tem os 27 estados", () => {
    expect(new Set(STATE_CODES).size).toBe(27);
  });

  it("usa as mesmas siglas que a leitura do local dos anúncios", () => {
    for (const state of STATE_CODES) expect(stateCode(STATE_NAMES[state])).toBe(state);
  });
});

describe("isStateCode", () => {
  it("aceita só siglas válidas, em maiúsculas", () => {
    expect(isStateCode("SP")).toBe(true);
    expect(isStateCode("sp")).toBe(false);
    expect(isStateCode("XX")).toBe(false);
  });
});

describe("buildStateSummaries", () => {
  it("cada estado com o seu resumo; ausente fica sem venda", () => {
    const states = buildStateSummaries({
      SP: { n: 297, p25: 0.36, median: 0.43, p75: 0.5 },
      MT: { n: 2, p25: 0.4, median: 0.41, p75: 0.42 },
    });
    expect(states).toHaveLength(27);
    expect(states.find(({ state }) => state === "SP")?.summary).toEqual({
      kind: "summary",
      n: 297,
      low: 0.36,
      median: 0.43,
      high: 0.5,
    });
    expect(states.find(({ state }) => state === "MT")?.summary).toEqual({ kind: "few", n: 2 });
    expect(states.find(({ state }) => state === "AC")?.summary).toEqual({ kind: "none" });
  });

  it("calcula concentração e viés de fonte única por estado", () => {
    const states = buildStateSummaries(
      {
        SC: { n: 100, p25: 0.28, median: 0.32, p75: 0.37 },
        SP: { n: 200, p25: 0.36, median: 0.43, p75: 0.5 },
        MG: { n: 100, p25: 0.33, median: 0.38, p75: 0.44 },
      },
      {
        SC: [{ name: "Detran-SC", sales: 100 }],
        SP: [
          { name: "Freitas", sales: 120 },
          { name: "Superbid", sales: 80 },
        ],
        MG: [
          { name: "Detran-MG", sales: 90 },
          { name: "Leilo", sales: 10 },
        ],
      },
    );
    const sc = states.find(({ state }) => state === "SC");
    const sp = states.find(({ state }) => state === "SP");
    const mg = states.find(({ state }) => state === "MG");

    expect(sc).toMatchObject({ sourceCount: 1, dominantSource: { name: "Detran-SC", share: 1 } });
    expect(sp).toMatchObject({ sourceCount: 2, dominantSource: { name: "Freitas", share: 0.6 } });
    expect(mg).toMatchObject({ sourceCount: 2, dominantSource: { name: "Detran-MG", share: 0.9 } });

    expect(sc && isSingleSourceBiased(sc)).toBe(true);
    expect(sp && isSingleSourceBiased(sp)).toBe(false);
    expect(mg && isSingleSourceBiased(mg)).toBe(true);
    expect(sc && sourceBiasNote(sc)).toBe("1 fonte (Detran-SC) — não representa todo o estado");
    expect(sp && sourceBiasNote(sp)).toBeNull();
    expect(mg && sourceBiasNote(mg)).toBe("90% em Detran-MG (2 fontes) — não representa todo o estado");
  });
});

describe("computeSourceConcentration", () => {
  it("ignora fontes sem venda e desempata por nome", () => {
    expect(computeSourceConcentration([])).toEqual({ sourceCount: 0, dominantSource: null });
    expect(computeSourceConcentration([{ name: "X", sales: 0 }])).toEqual({ sourceCount: 0, dominantSource: null });
    expect(isSingleSourceBiased({ sourceCount: 0, dominantSource: null })).toBe(false);
    expect(
      computeSourceConcentration([
        { name: "Beta", sales: 10 },
        { name: "Alfa", sales: 10 },
      ]),
    ).toEqual({ sourceCount: 2, dominantSource: { name: "Alfa", share: 0.5 } });
  });
});
