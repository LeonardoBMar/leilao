import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  compareLotsHref,
  currentBidInputSchema,
  lotFiltersSchema,
  lotInputSchema,
  lotParams,
  parseCompareLotParams,
  parseLotParams,
} from "./schemas";

const validForm = {
  lotNumber: "  0152 ",
  brand: "Toyota",
  model: "Corolla",
  vehicleVersion: "",
  modelYear: "2020",
  manufactureYear: "2019",
  mileageKm: "",
  startingBid: "25.000,00",
  currentBid: "",
  lotUrl: "",
  isFollowed: "on",
  notes: "",
};

function fieldErrors(input: Record<string, string>) {
  const result = lotInputSchema.safeParse(input);
  return result.success ? {} : z.flattenError(result.error).fieldErrors;
}

describe("lotInputSchema", () => {
  it("normaliza o formulário (RF-02)", () => {
    expect(lotInputSchema.parse(validForm)).toEqual({
      lotNumber: "0152",
      brand: "Toyota",
      model: "Corolla",
      vehicleVersion: undefined,
      modelYear: 2020,
      manufactureYear: 2019,
      mileageKm: undefined,
      startingBid: 2_500_000,
      currentBid: undefined,
      lotUrl: undefined,
      isFollowed: true,
      notes: undefined,
    });
  });

  it("mantém o número do lote como texto, preservando zeros e sufixos", () => {
    expect(lotInputSchema.parse({ ...validForm, lotNumber: "152-A" }).lotNumber).toBe("152-A");
  });

  it("distingue quilometragem desconhecida (vazio) de zero informado", () => {
    expect(lotInputSchema.parse({ ...validForm, mileageKm: "" }).mileageKm).toBeUndefined();
    expect(lotInputSchema.parse({ ...validForm, mileageKm: "0" }).mileageKm).toBe(0);
    expect(lotInputSchema.parse({ ...validForm, mileageKm: "87.500" }).mileageKm).toBe(87_500);
  });

  it("checkbox ausente significa não acompanhar", () => {
    const { isFollowed: _omit, ...withoutCheckbox } = validForm;
    expect(lotInputSchema.parse(withoutCheckbox).isFollowed).toBe(false);
  });

  it("rejeita ano de fabricação posterior ao ano-modelo", () => {
    expect(fieldErrors({ ...validForm, manufactureYear: "2021" })).toEqual({
      manufactureYear: ["O ano de fabricação não pode ser posterior ao ano-modelo."],
    });
  });

  it("exige lances positivos (SPEC §7.6) e campos obrigatórios", () => {
    expect(Object.keys(fieldErrors({ ...validForm, lotNumber: " ", modelYear: "", currentBid: "0" })).sort()).toEqual([
      "currentBid",
      "lotNumber",
      "modelYear",
    ]);
  });
});

describe("currentBidInputSchema", () => {
  it("vazio limpa; valor vira centavos", () => {
    expect(currentBidInputSchema.parse({ currentBid: "" })).toEqual({ currentBid: undefined });
    expect(currentBidInputSchema.parse({ currentBid: "38.500" })).toEqual({ currentBid: 3_850_000 });
  });
});

describe("lotFiltersSchema", () => {
  it("usa padrões e ignora valores inválidos", () => {
    expect(lotFiltersSchema.parse({ analise: "talvez", acompanhados: "sim", pagina: "0" })).toEqual({
      search: undefined,
      followedOnly: false,
      analysis: undefined,
      result: undefined,
      archived: false,
      position: undefined,
      timing: undefined,
      sort: "leilao",
      page: 1,
    });
  });

  it("lê filtros válidos", () => {
    expect(
      lotFiltersSchema.parse({ busca: "corolla", acompanhados: "1", analise: "com", resultado: "sem" }),
    ).toMatchObject({ search: "corolla", followedOnly: true, analysis: "com", result: "sem" });
    expect(lotFiltersSchema.parse({ analise: "rascunho" })).toMatchObject({ analysis: "rascunho" });
  });

  it("lance × limite, leilão e ordem; a URL canônica não leva padrões nem página", () => {
    const raw = { busca: "fox", posicao: "acima", leilao: "proximos", ordem: "folga", arquivados: "1" };
    const filters = parseLotParams({ ...raw, pagina: "2", ordem: ["folga", "leilao"] });
    expect(filters).toMatchObject({ position: "acima", timing: "proximos", sort: "folga", page: 2 });
    expect(lotParams(filters)).toEqual(raw);
    expect(lotParams(parseLotParams({ ordem: "leilao" }))).toEqual({});
  });
});

describe("parseCompareLotParams e compareLotsHref", () => {
  const ID_1 = "01990000-0000-7000-8000-000000000001";
  const ID_2 = "01990000-0000-7000-8000-000000000002";
  const ID_3 = "01990000-0000-7000-8000-000000000003";
  const ID_4 = "01990000-0000-7000-8000-000000000004";
  const ID_5 = "01990000-0000-7000-8000-000000000005";

  it("aceita lista em CSV ou repetida, remove duplicatas e limita a 4 lotes", () => {
    expect(parseCompareLotParams({ lotes: `${ID_1}, ${ID_2},${ID_1},invalido,${ID_3},${ID_4},${ID_5}` })).toEqual({
      ids: [ID_1, ID_2, ID_3, ID_4],
      ignoredCount: 2,
    });

    expect(parseCompareLotParams({ lotes: [ID_2, `${ID_3},${ID_1}`] })).toEqual({
      ids: [ID_2, ID_3, ID_1],
      ignoredCount: 0,
    });

    expect(parseCompareLotParams({})).toEqual({ ids: [], ignoredCount: 0 });
  });

  it("gera href deduplicado e limitado a 4 lotes", () => {
    expect(compareLotsHref([])).toBe("/minhas-analises/comparar");
    expect(compareLotsHref([ID_1, ID_2, ID_1, ID_3, ID_4, ID_5])).toBe(
      `/minhas-analises/comparar?lotes=${ID_1},${ID_2},${ID_3},${ID_4}`,
    );
  });
});
