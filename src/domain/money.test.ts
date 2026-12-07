import { describe, expect, it } from "vitest";

import {
  applyRate,
  bps,
  cents,
  MAX_CENTS,
  parseBRL,
  parseFlexibleBRL,
  parsePercent,
  roundCents,
  sumCents,
} from "./money";

describe("parsePercent", () => {
  it.each([
    ["5", 500],
    ["5,25", 525],
    ["5,25%", 525],
    ["0", 0],
    ["100", 10_000],
  ])("converte %s em %i pontos-base", (input, expected) => {
    expect(parsePercent(input)).toBe(expected);
  });

  it.each(["", "-1", "100,01", "5,255", "abc"])("rejeita %s", (input) => {
    expect(parsePercent(input)).toBeNull();
  });
});

describe("applyRate", () => {
  it("arredonda meio centavo para cima com aritmética inteira", () => {
    expect(applyRate(cents(10), bps(500))).toBe(1);
    expect(applyRate(cents(3_352_381), bps(500))).toBe(167_619);
    expect(applyRate(cents(2_147_483_647), bps(10_000))).toBe(2_147_483_647);
  });

  it("recusa valor negativo e taxa fora da faixa", () => {
    expect(() => applyRate(cents(-1), bps(500))).toThrow(RangeError);
    expect(() => bps(10_001)).toThrow(RangeError);
    expect(() => bps(1.5)).toThrow(RangeError);
  });
});

describe("sumCents", () => {
  it("soma valores em centavos", () => {
    expect(sumCents([cents(1), cents(2), cents(3)])).toBe(6);
    expect(sumCents([])).toBe(0);
  });
});

describe("parseBRL", () => {
  it.each([
    ["1.234,56", 123456],
    ["R$ 1.234,56", 123456],
    ["1234", 123400],
    ["0,5", 50],
    ["-1,5", -150],
    ["12.000", 1200000],
  ])("converte %s em %i centavos", (input, expected) => {
    expect(parseBRL(input)).toBe(expected);
  });

  it.each(["", "abc", "1,234", "1,2,3", "9999999999999999", "-9999999999999999"])("rejeita %s sem lançar", (input) => {
    expect(parseBRL(input)).toBeNull();
  });

  it("aceita o teto int4 e representa valores inteiros seguros", () => {
    expect(parseBRL("21.474.836,47")).toBe(MAX_CENTS);
  });
});

describe("parseFlexibleBRL", () => {
  it.each([
    ["R$ 850.00", 85_000],
    ["r$ 850.00", 85_000],
    ["1200.5", 120_050],
    ["62500.00", 6_250_000],
    ["42,500.00", 4_250_000],
    ["1,200.50", 120_050],
    ["1.850,00", 185_000],
    ["12.000", 1_200_000],
  ])("converte %s em %i centavos sem inflar ponto decimal", (input, expected) => {
    expect(parseFlexibleBRL(input)).toBe(expected);
  });

  it.each(["42500.000", "1000.000", "1.23.456", "12,34,56.00", "abc"])("rejeita formato ambíguo %s", (input) => {
    expect(parseFlexibleBRL(input)).toBeNull();
  });
});

describe("roundCents", () => {
  it("arredonda meio centavo para longe de zero", () => {
    expect(roundCents(0.5)).toBe(1);
    expect(roundCents(-0.5)).toBe(-1);
    expect(roundCents(2.4)).toBe(2);
  });
});

describe("cents", () => {
  it("recusa valores fracionários", () => {
    expect(() => cents(1.5)).toThrow(RangeError);
  });
});
