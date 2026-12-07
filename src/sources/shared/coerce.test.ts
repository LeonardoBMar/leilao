import { describe, expect, it } from "vitest";

import { bps, cents } from "@/domain/money";

import {
  filterOriginUrls,
  hasKeyFromText,
  isRecord,
  parseIsoDate,
  parseMileageKm,
  parsePositiveBRL,
  parsePositiveDecimalReais,
  parseTwoDigitYear,
  percentToBps,
  positiveDecimalText,
} from "./coerce";

describe("shared/coerce", () => {
  it("parsePositiveBRL converte reais positivos e descarta zero, negativos e vazios", () => {
    expect(parsePositiveBRL("R$ 1.500,50")).toBe(cents(150_050));
    expect(parsePositiveBRL("2400")).toBe(cents(240_000));
    expect(parsePositiveBRL("R$ 0,00")).toBeNull();
    expect(parsePositiveBRL("-500")).toBeNull();
    expect(parsePositiveBRL("")).toBeNull();
    expect(parsePositiveBRL(null)).toBeNull();
  });

  it("positiveDecimalText e parsePositiveDecimalReais normalizam decimais positivos", () => {
    expect(positiveDecimalText(24800)).toBe("24800");
    expect(positiveDecimalText(" 1250.50 ")).toBe("1250.50");
    expect(positiveDecimalText("0")).toBeNull();
    expect(positiveDecimalText("-10")).toBeNull();
    expect(positiveDecimalText(null)).toBeNull();

    expect(parsePositiveDecimalReais("1250.50")).toBe(cents(125_050));
    expect(parsePositiveDecimalReais("0")).toBeNull();
    expect(parsePositiveDecimalReais(null)).toBeNull();
  });

  it("parseIsoDate converte ISO válida e retorna null para inválida ou ausente", () => {
    expect(parseIsoDate("2026-10-15T14:00:00Z")).toEqual(new Date("2026-10-15T14:00:00Z"));
    expect(parseIsoDate("data-invalida")).toBeNull();
    expect(parseIsoDate("")).toBeNull();
    expect(parseIsoDate(null)).toBeNull();
  });

  it("parseTwoDigitYear trata 2 e 4 dígitos com pivô no ano seguinte", () => {
    const now = new Date("2026-10-10T00:00:00Z");
    expect(parseTwoDigitYear("2022", now)).toBe(2022);
    expect(parseTwoDigitYear("1899", now)).toBeNull();
    expect(parseTwoDigitYear("2028", now)).toBeNull();
    expect(parseTwoDigitYear("27", now)).toBe(2027);
    expect(parseTwoDigitYear("28", now)).toBe(1928);
    expect(parseTwoDigitYear("98", now)).toBe(1998);
    expect(parseTwoDigitYear("abc", now)).toBeNull();
    expect(parseTwoDigitYear(undefined, now)).toBeNull();
  });

  it("percentToBps converte número ou string BR/US entre 0 e 100%", () => {
    expect(percentToBps(5)).toBe(bps(500));
    expect(percentToBps("5,5")).toBe(bps(550));
    expect(percentToBps("0")).toBe(bps(0));
    expect(percentToBps(100)).toBe(bps(10_000));
    expect(percentToBps(-1)).toBeNull();
    expect(percentToBps(101)).toBeNull();
    expect(percentToBps("")).toBeNull();
    expect(percentToBps(null)).toBeNull();
  });

  it("parseMileageKm aceita positivos abaixo de 2 milhões e rejeita zero ou absurdos", () => {
    expect(parseMileageKm("45.200 km")).toBe(45_200);
    expect(parseMileageKm("Hodômetro: 120000 (atualizado 2026)")).toBe(120_000);
    expect(parseMileageKm("0 km")).toBeNull();
    expect(parseMileageKm("2.000.000 km")).toBeNull();
    expect(parseMileageKm("sem informação")).toBeNull();
    expect(parseMileageKm(null)).toBeNull();
  });

  it("hasKeyFromText identifica presença ou ausência de chave", () => {
    expect(hasKeyFromText("Veículo com chave reserva")).toBe(true);
    expect(hasKeyFromText("SEM CHAVES no pátio")).toBe(false);
    expect(hasKeyFromText("Bom estado")).toBeNull();
    expect(hasKeyFromText(null)).toBeNull();
  });

  it("filterOriginUrls filtra pela origem, apara e remove duplicatas", () => {
    expect(
      filterOriginUrls(
        [" https://img.example.com/a.jpg ", "https://evil.com/b.jpg", "https://img.example.com/a.jpg", ""],
        "https://img.example.com/",
      ),
    ).toEqual(["https://img.example.com/a.jpg"]);
  });

  it("isRecord aceita objetos simples e rejeita null/arrays/primitivos", () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);
    expect(isRecord("texto")).toBe(false);
  });
});
