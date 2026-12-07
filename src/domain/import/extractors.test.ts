import { describe, expect, it } from "vitest";

import { bps, cents } from "@/domain/money";

import {
  extractAdminFeeCents,
  extractBidCents,
  extractCommissionBps,
  extractDateIso,
  extractLocation,
  extractLotNumber,
  extractMileage,
  extractYears,
} from "./extractors";

describe("domain/import/extractors", () => {
  it("extrai anos em barra, rotulados ou isolados rejeitando intervalos incoerentes", () => {
    expect(extractYears("2021/2022")).toEqual({ manufactureYear: 2021, modelYear: 2022 });
    expect(extractYears("2020/2025")).toEqual({ manufactureYear: null, modelYear: 2020 });
    expect(extractYears("Ano modelo: 2023")).toEqual({ manufactureYear: null, modelYear: 2023 });
    expect(extractYears("Sem ano")).toEqual({ manufactureYear: null, modelYear: null });
  });

  it("extrai quilometragem, lance, comissão (com teto >30%) e taxa administrativa", () => {
    expect(extractMileage("Hodômetro: 120.500")).toBe(120_500);
    expect(extractMileage("9999999 km")).toBeNull();
    expect(extractBidCents("maior lance: r$ 42.100,00")).toBe(cents(4_210_000));
    expect(extractCommissionBps("5,5% de comissao")).toBe(bps(550));
    expect(extractCommissionBps("comissao 45%")).toBeNull();
    expect(extractAdminFeeCents("taxa de patio: r$ 1.200,00")).toBe(cents(120_000));
  });

  it("extrai cidade/UF validando UF real, datas brasileiras válidas e número do lote", () => {
    expect(extractLocation("Retirada: Campinas/SP")).toEqual({ city: "Campinas", state: "SP" });
    expect(extractLocation("Cidade: Teste/ZZ")).toEqual({ city: null, state: null });
    expect(extractDateIso("31/02/2026 10:00")).toBeNull();
    expect(extractDateIso("10/11/2026")).toBe("2026-11-10T13:00:00.000Z");
    expect(extractLotNumber("Lote #AB-12", null)).toBe("AB-12");
    expect(extractLotNumber("Sem identificacao", "https://site.example/lote/9988")).toBe("9988");
  });
});
