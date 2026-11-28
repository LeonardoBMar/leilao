import { describe, expect, it } from "vitest";

import { DEFAULT_RESEARCH_FILTERS } from "@/domain/research/filters";
import { buildStateSummaries } from "@/domain/research/states";

import { stateMapRegions, stateRangeRows, whereRangeRows } from "./state-regions";

const view = {
  metric: "ratio" as const,
  states: buildStateSummaries({
    SP: { n: 297, p25: 0.36, median: 0.43, p75: 0.5 },
    GO: { n: 233, p25: 0.5, median: 0.56, p75: 0.62 },
    MT: { n: 2, p25: 0.4, median: 0.45, p75: 0.5 },
  }),
};

describe("stateMapRegions", () => {
  const { regions, legend } = stateMapRegions(view, { ...DEFAULT_RESEARCH_FILTERS, state: "SP" });
  const region = (state: string) => regions.find((item) => item.state === state);

  it("estado com amostra: cor pela mediana, valor, dica e link que limpa a UF já escolhida", () => {
    expect(region("SP")).toMatchObject({
      value: "43%",
      tone: { kind: "colored", step: 1 },
      selected: true,
      href: "/mercado/panorama",
      ariaLabel: "São Paulo: mediana 43% da FIPE, 297 vendas",
      tooltip: {
        title: "São Paulo",
        lines: [
          "Mediana 43% da FIPE",
          "Metade das vendas entre 36% e 50%",
          "297 vendas",
          "Clique para voltar ao Brasil",
        ],
      },
    });
    expect(region("GO")).toMatchObject({ tone: { kind: "colored", step: 5 }, href: "/mercado/panorama?uf=GO" });
  });

  it("poucas vendas: só a contagem, sem cor; nenhuma venda: sem link", () => {
    expect(region("MT")).toMatchObject({ value: "(2)", tone: { kind: "few" }, href: "/mercado/panorama?uf=MT" });
    expect(region("AC")).toMatchObject({ tone: { kind: "empty" }, href: undefined, ariaLabel: "Acre: nenhuma venda" });
  });

  it("a legenda mostra só os passos usados e os casos sem cor", () => {
    expect(legend.map((item) => item.label)).toEqual(["43%–46%", "53%–56%", "(n) 1 a 4 vendas", "nenhuma venda"]);
  });

  it("em lance final, o mapa escreve os milhares de reais e a dica leva o valor completo", () => {
    const price = stateMapRegions(
      {
        metric: "price",
        states: buildStateSummaries({ GO: { n: 15, p25: 3_500_000, median: 3_894_000, p75: 4_200_000 } }),
      },
      { ...DEFAULT_RESEARCH_FILTERS, vehicle: { brand: "CHEVROLET", model: "ONIX" }, metric: "price" },
    );
    const go = price.regions.find((item) => item.state === "GO");
    expect(go?.value).toBe("38,9");
    expect(price.legendTitle).toBe("Mediana do lance final, em milhares de R$");
    expect(go?.ariaLabel.replace(/\s/g, " ")).toBe("Goiás: mediana R$ 38,9 mil de lance final, 15 vendas");
  });

  it("exibe aviso de viés de fonte única no tooltip e suprime quando o usuário já filtrou uma fonte", () => {
    const biasedView = {
      metric: "ratio" as const,
      states: buildStateSummaries(
        { SC: { n: 80, p25: 0.25, median: 0.3, p75: 0.36 } },
        { SC: [{ name: "Detran-SC", sales: 80 }] },
      ),
    };
    const unfiltered = stateMapRegions(biasedView, DEFAULT_RESEARCH_FILTERS);
    const scUnfiltered = unfiltered.regions.find((item) => item.state === "SC");
    expect(scUnfiltered?.tooltip.lines).toContain("1 fonte (Detran-SC) — não representa todo o estado");

    const filtered = stateMapRegions(biasedView, { ...DEFAULT_RESEARCH_FILTERS, source: "detran-sc" });
    const scFiltered = filtered.regions.find((item) => item.state === "SC");
    expect(scFiltered?.tooltip.lines).not.toContain("1 fonte (Detran-SC) — não representa todo o estado");
  });
});

describe("stateRangeRows", () => {
  const list = stateRangeRows(view, { ...DEFAULT_RESEARCH_FILTERS, state: "SP" });

  it("ordena da menor para a maior mediana e escreve o valor de cada estado", () => {
    expect(list.rows.map((row) => [row.key, row.valueLabel])).toEqual([
      ["SP", "43%"],
      ["GO", "56%"],
    ]);
  });

  it("o link do estado escolhido volta ao Brasil e o dos outros escolhe a UF", () => {
    expect(list.rows.map((row) => row.href)).toEqual(["/mercado/panorama", "/mercado/panorama?uf=GO"]);
  });

  it("estado com poucas vendas sai à parte, sem mediana", () => {
    expect(list.few).toEqual([{ state: "MT", sales: 2 }]);
  });

  it("a escala comum vai de 0 até o fim do eixo do % da FIPE", () => {
    expect(list.domain).toEqual([0, 1]);
  });

  it("em lance final, a escala acompanha a maior faixa e o valor é escrito em milhares", () => {
    const price = stateRangeRows(
      {
        metric: "price",
        states: buildStateSummaries({ SP: { n: 40, p25: 2_500_000, median: 3_890_000, p75: 5_000_000 } }),
      },
      { ...DEFAULT_RESEARCH_FILTERS, vehicle: { brand: "FIAT", model: "UNO" }, metric: "price" },
    );
    expect(price.rows[0]?.valueLabel).toBe("38,9");
    expect(price.domain).toEqual([0, 5_000_000]);
  });
});

describe("whereRangeRows", () => {
  const summary = (n: number, median: number) => ({
    kind: "summary" as const,
    n,
    low: median - 0.05,
    median,
    high: median + 0.05,
  });
  const where = {
    metric: "ratio" as const,
    regionLabel: "São Carlos/SP",
    distance: [
      { band: "ate100" as const, summary: summary(40, 0.42) },
      { band: "ate300" as const, summary: { kind: "few" as const, n: 3 } },
      { band: "mais300" as const, summary: summary(20, 0.5) },
      { band: null, summary: { kind: "few" as const, n: 4 } },
    ],
    places: [
      { state: "SP" as const, source: { id: "superbid", name: "Superbid" }, summary: summary(30, 0.4) },
      { state: "GO" as const, source: { id: "leilo", name: "Leilo" }, summary: summary(10, 0.55) },
      { state: "MT" as const, source: { id: "leilo", name: "Leilo" }, summary: { kind: "few" as const, n: 2 } },
    ],
  };

  it("faixas com base na ordem e as sem cidade só contadas", () => {
    const result = whereRangeRows(where, DEFAULT_RESEARCH_FILTERS);
    expect(result.distance.map((row) => row.label)).toEqual(["Até 100 km", "Mais de 300 km"]);
    expect(result.unknownDistance).toBe(4);
  });

  it("pares estado e fonte com base aplicam os dois filtros; o escolhido limpa", () => {
    const result = whereRangeRows(where, DEFAULT_RESEARCH_FILTERS);
    expect(result.places.map((row) => [row.label, row.href])).toEqual([
      ["SP · Superbid", "/mercado/panorama?uf=SP&fonte=superbid"],
      ["GO · Leilo", "/mercado/panorama?uf=GO&fonte=leilo"],
    ]);
    expect(result.places[1]?.faint).toBe(true);
    expect(result.otherPlaces).toBe(1);
    const chosen = whereRangeRows(where, { ...DEFAULT_RESEARCH_FILTERS, state: "SP", source: "superbid" });
    expect(chosen.places[0]?.href).toBe("/mercado/panorama");
  });
});
