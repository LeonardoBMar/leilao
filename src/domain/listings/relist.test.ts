import { describe, expect, it } from "vitest";

import { cents } from "../money";
import {
  classifyRelistOutcome,
  detectRelistHistory,
  isRelistEligible,
  matchesRelistCandidate,
  RELIST_LOOKBACK_DAYS,
  RELIST_MAX_APPEARANCES,
  RELIST_MAX_MILEAGE_DIFF_KM,
  type RelistRecord,
} from "./relist";

const NOW = new Date("2026-11-29T15:00:00Z");

function makeRecord(overrides: Partial<RelistRecord> = {}): RelistRecord {
  return {
    id: "listing-current",
    sourceId: "leilo",
    externalId: "ext-current",
    url: "https://leilo.com.br/lote/ext-current",
    lotNumber: "042",
    auctionExternalId: "auc-200",
    auctionName: "Leilão SP 29/11",
    vehicleKey: "HYUNDAI|HB20",
    modelYear: 2022,
    manufactureYear: 2021,
    damageLevel: null,
    mileageKm: 54_200,
    municipalityId: 3550308,
    city: "São Paulo",
    state: "SP",
    yardName: "Pátio Guarulhos",
    color: "Branca",
    fuel: "Flex",
    fipeCode: "015165-3",
    sellerName: "Banco Santander",
    status: "open",
    currentBid: cents(36_000_00),
    minimumBid: cents(35_000_00),
    finalBid: null,
    bidCount: 2,
    firstSeenAt: new Date("2026-11-25T10:00:00Z"),
    lastSeenAt: new Date("2026-11-29T12:00:00Z"),
    endsAt: new Date("2026-12-01T14:00:00Z"),
    ...overrides,
  };
}

function makePrevious(overrides: Partial<RelistRecord> = {}): RelistRecord {
  return makeRecord({
    id: "listing-prev-1",
    externalId: "ext-prev-1",
    url: "https://leilo.com.br/lote/ext-prev-1",
    lotNumber: "018",
    auctionExternalId: "auc-180",
    auctionName: "Leilão SP 15/11",
    status: "conditional",
    currentBid: cents(42_000_00),
    minimumBid: cents(35_000_00),
    finalBid: cents(42_000_00),
    bidCount: 11,
    firstSeenAt: new Date("2026-11-10T10:00:00Z"),
    lastSeenAt: new Date("2026-11-15T18:00:00Z"),
    endsAt: new Date("2026-11-15T14:00:00Z"),
    ...overrides,
  });
}

describe("isRelistEligible", () => {
  it("aceita anúncio com fonte, veículo, ano, km positivo e local", () => {
    expect(isRelistEligible(makeRecord())).toBe(true);
  });

  it("recusa quando falta mileageKm ou é zero (evita falso positivo de frota)", () => {
    expect(isRelistEligible(makeRecord({ mileageKm: null }))).toBe(false);
    expect(isRelistEligible(makeRecord({ mileageKm: 0 }))).toBe(false);
  });

  it("recusa sem vehicleKey, modelYear ou localização", () => {
    expect(isRelistEligible(makeRecord({ vehicleKey: null }))).toBe(false);
    expect(isRelistEligible(makeRecord({ modelYear: null }))).toBe(false);
    expect(isRelistEligible(makeRecord({ municipalityId: null, city: null, yardName: null }))).toBe(false);
  });
});

describe("matchesRelistCandidate", () => {
  it("casa veículo anterior na mesma fonte dentro da tolerância de ±50 km", () => {
    const target = makeRecord({ mileageKm: 54_200 });
    const prev = makePrevious({ mileageKm: 54_200 - RELIST_MAX_MILEAGE_DIFF_KM });
    expect(matchesRelistCandidate(target, prev)).toBe(true);
  });

  it("rejeita diferença de quilometragem acima da tolerância", () => {
    const target = makeRecord({ mileageKm: 54_200 });
    const prev = makePrevious({ mileageKm: 54_200 - RELIST_MAX_MILEAGE_DIFF_KM - 1 });
    expect(matchesRelistCandidate(target, prev)).toBe(false);
  });

  it("rejeita o próprio anúncio ou outro lote no mesmo leilão", () => {
    const target = makeRecord();
    expect(matchesRelistCandidate(target, target)).toBe(false);
    expect(matchesRelistCandidate(target, makePrevious({ auctionExternalId: target.auctionExternalId }))).toBe(false);
  });

  it("rejeita fonte, veículo, ano-modelo ou nível de dano diferentes", () => {
    const target = makeRecord({ damageLevel: "small" });
    expect(matchesRelistCandidate(target, makePrevious({ damageLevel: "small", sourceId: "freitas" }))).toBe(false);
    expect(matchesRelistCandidate(target, makePrevious({ damageLevel: "small", vehicleKey: "FIAT|ARGO" }))).toBe(false);
    expect(matchesRelistCandidate(target, makePrevious({ damageLevel: "small", modelYear: 2023 }))).toBe(false);
    expect(matchesRelistCandidate(target, makePrevious({ damageLevel: "medium" }))).toBe(false);
    expect(matchesRelistCandidate(target, makePrevious({ damageLevel: null }))).toBe(false);
  });

  it("rejeita pátio ou cidade distintos e aceita normalização de acentos", () => {
    const target = makeRecord({ municipalityId: null, city: "São Paulo", state: "SP", yardName: "Pátio Guarulhos" });
    expect(
      matchesRelistCandidate(
        target,
        makePrevious({ municipalityId: null, city: "SAO PAULO", state: "sp", yardName: "PATIO GUARULHOS" }),
      ),
    ).toBe(true);
    expect(
      matchesRelistCandidate(
        target,
        makePrevious({ municipalityId: null, city: "São Paulo", state: "SP", yardName: "Pátio Osasco" }),
      ),
    ).toBe(false);
    expect(
      matchesRelistCandidate(
        target,
        makePrevious({ municipalityId: null, city: "Campinas", state: "SP", yardName: null }),
      ),
    ).toBe(false);
  });

  it("aplica vetos quando cor, combustível, FIPE, ano fab. ou comitente divergem", () => {
    const target = makeRecord();
    expect(matchesRelistCandidate(target, makePrevious({ color: "Preta" }))).toBe(false);
    expect(matchesRelistCandidate(target, makePrevious({ fuel: "Diesel" }))).toBe(false);
    expect(matchesRelistCandidate(target, makePrevious({ fipeCode: "015999-9" }))).toBe(false);
    expect(matchesRelistCandidate(target, makePrevious({ manufactureYear: 2022 }))).toBe(false);
    expect(matchesRelistCandidate(target, makePrevious({ sellerName: "Localiza" }))).toBe(false);
  });

  it("ignora atributos ausentes em um dos lados sem vetar indevidamente", () => {
    const target = makeRecord({ color: null, fuel: null, fipeCode: null, sellerName: null });
    expect(matchesRelistCandidate(target, makePrevious())).toBe(true);
  });

  it("rejeita candidatos posteriores, simultâneos ou fora da janela de 180 dias", () => {
    const targetEnd = new Date("2026-12-01T14:00:00Z");
    const target = makeRecord({ endsAt: targetEnd });
    const tooOld = new Date(targetEnd.getTime() - (RELIST_LOOKBACK_DAYS + 1) * 24 * 60 * 60 * 1000);
    expect(matchesRelistCandidate(target, makePrevious({ endsAt: tooOld }))).toBe(false);
    expect(matchesRelistCandidate(target, makePrevious({ endsAt: new Date("2026-12-05T14:00:00Z") }))).toBe(false);
    expect(
      matchesRelistCandidate(target, makePrevious({ status: "open", endsAt: new Date("2026-11-30T14:00:00Z") })),
    ).toBe(false);
    // Mesmo encerrado (`unsold`), se ainda estava aberto quando o alvo surgiu, são dois lotes simultâneos.
    expect(
      matchesRelistCandidate(
        target,
        makePrevious({
          status: "unsold",
          endsAt: new Date("2026-11-26T14:00:00Z"),
        }),
      ),
    ).toBe(false);
    // Sem auctionExternalId, mesmo nome de pregão em datas quase simultâneas é rejeitado.
    expect(
      matchesRelistCandidate(
        makeRecord({
          auctionExternalId: null,
          auctionName: "Leilão SP 29/11",
          firstSeenAt: new Date("2026-11-29T10:00:00Z"),
        }),
        makePrevious({
          auctionExternalId: null,
          auctionName: "LEILAO SP 29/11",
          endsAt: new Date("2026-11-30T14:00:00Z"),
        }),
      ),
    ).toBe(false);
  });

  it("aceita candidato aberto já expirado antes do alvo surgir e retirado antes do fim previsto", () => {
    const target = makeRecord({ firstSeenAt: new Date("2026-11-25T10:00:00Z") });
    expect(
      matchesRelistCandidate(
        target,
        makePrevious({
          status: "open",
          endsAt: new Date("2026-11-20T14:00:00Z"),
        }),
      ),
    ).toBe(true);

    const withdrawnEarly = makePrevious({
      status: "withdrawn",
      lastSeenAt: new Date("2026-11-20T12:00:00Z"),
      endsAt: new Date("2026-12-02T14:00:00Z"),
    });
    expect(matchesRelistCandidate(target, withdrawnEarly)).toBe(true);
    const history = detectRelistHistory(target, [withdrawnEarly], NOW);
    expect(history?.latest.occurredAt).toEqual(new Date("2026-11-20T12:00:00Z"));
  });

  it("veta UF diferente mesmo com pátio homônimo e aceita UF por extenso ou FIPE sem hífen", () => {
    const target = makeRecord({
      municipalityId: 3550308,
      city: null,
      state: "SP",
      yardName: "Pátio Central",
      fipeCode: "015165-3",
    });
    expect(
      matchesRelistCandidate(
        target,
        makePrevious({
          municipalityId: null,
          city: "Curitiba",
          state: "PR",
          yardName: "Pátio Central",
        }),
      ),
    ).toBe(false);

    expect(
      matchesRelistCandidate(
        target,
        makePrevious({
          municipalityId: null,
          city: "São Paulo",
          state: "São Paulo",
          yardName: "Pátio Central",
          fipeCode: "0151653",
        }),
      ),
    ).toBe(true);
  });
});

describe("classifyRelistOutcome", () => {
  it("classifica condicional, sem arrematação (com e sem lance), retirado, vendido e desconhecido", () => {
    expect(
      classifyRelistOutcome({
        status: "conditional",
        finalBid: cents(42_000_00),
        currentBid: null,
        minimumBid: cents(35_000_00),
      }),
    ).toEqual({
      outcomeKind: "conditional_denied",
      lastBid: cents(42_000_00),
      minimumBid: cents(35_000_00),
    });

    expect(
      classifyRelistOutcome({
        status: "unsold",
        finalBid: null,
        currentBid: cents(0),
        minimumBid: cents(35_000_00),
      }),
    ).toEqual({
      outcomeKind: "unsold_no_bid",
      lastBid: null,
      minimumBid: cents(35_000_00),
    });

    expect(
      classifyRelistOutcome({
        status: "unsold",
        finalBid: null,
        currentBid: cents(38_000_00),
        minimumBid: cents(35_000_00),
      }),
    ).toEqual({
      outcomeKind: "unsold_with_bid",
      lastBid: cents(38_000_00),
      minimumBid: cents(35_000_00),
    });

    expect(
      classifyRelistOutcome({
        status: "sold",
        finalBid: cents(45_000_00),
        currentBid: null,
        minimumBid: null,
      }).outcomeKind,
    ).toBe("sold_relisted");

    expect(
      classifyRelistOutcome({
        status: "withdrawn",
        finalBid: null,
        currentBid: null,
        minimumBid: null,
      }).outcomeKind,
    ).toBe("withdrawn");
  });
});

describe("detectRelistHistory", () => {
  it("ordena da aparição mais recente para a mais antiga, calcula daysAgo e limita lista detalhada preservando count", () => {
    const target = makeRecord();
    const candidates: RelistRecord[] = Array.from({ length: RELIST_MAX_APPEARANCES + 2 }, (_, index) => {
      const daysBack = (index + 1) * 14;
      const endsAt = new Date(NOW.getTime() - daysBack * 24 * 60 * 60 * 1000);
      return makePrevious({
        id: `prev-${index + 1}`,
        externalId: `ext-prev-${index + 1}`,
        auctionExternalId: `auc-${100 - index}`,
        endsAt,
        status: index === 0 ? "conditional" : "unsold",
        finalBid: index === 0 ? cents(42_000_00) : null,
        currentBid: null,
      });
    });

    const history = detectRelistHistory(target, [...candidates].reverse(), NOW);
    expect(history).not.toBeNull();
    expect(history?.count).toBe(RELIST_MAX_APPEARANCES + 2);
    expect(history?.appearances).toHaveLength(RELIST_MAX_APPEARANCES);
    expect(history?.latest.listingId).toBe("prev-1");
    expect(history?.latest.daysAgo).toBe(14);
    expect(history?.latest.outcomeKind).toBe("conditional_denied");
    expect(history?.latest.lastBid).toBe(cents(42_000_00));
  });

  it("retorna null quando não há reaparições compatíveis", () => {
    const target = makeRecord();
    expect(detectRelistHistory(target, [], NOW)).toBeNull();
    expect(detectRelistHistory(target, [makePrevious({ mileageKm: 90_000 })], NOW)).toBeNull();
  });
});
