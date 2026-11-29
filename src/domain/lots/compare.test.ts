import { describe, expect, it } from "vitest";

import { emptyDiligenceChecklist } from "@/domain/lots/diligence";
import { cents } from "@/domain/money";

import { buildLotComparison, canCompareCount, type LotCompareCandidate } from "./compare";

function checklistWith(doneKeys: readonly (keyof ReturnType<typeof emptyDiligenceChecklist>["items"])[]) {
  const checklist = emptyDiligenceChecklist();
  for (const key of doneKeys) checklist.items[key] = true;
  return checklist;
}

const NOW = new Date("2026-11-29T12:00:00.000Z");

describe("canCompareCount", () => {
  it("aceita entre 2 e 4 lotes", () => {
    expect(canCompareCount(0)).toBe(false);
    expect(canCompareCount(1)).toBe(false);
    expect(canCompareCount(2)).toBe(true);
    expect(canCompareCount(3)).toBe(true);
    expect(canCompareCount(4)).toBe(true);
    expect(canCompareCount(5)).toBe(false);
  });
});

describe("buildLotComparison", () => {
  it("calcula métricas derivadas e destaques objetivos entre lotes candidatos", () => {
    const candidates: LotCompareCandidate[] = [
      {
        id: "lot-a",
        currentBid: cents(3_000_000),
        fixedLimit: { isViable: true, maxBid: cents(3_800_000) },
        totalAtMaxBid: cents(4_500_000),
        marginAtMaxBid: cents(900_000),
        expectedHoldDays: 60,
        price: {
          kind: "comparables",
          level: "model",
          sameOrigin: false,
          confidence: "high",
          n: 12,
          median: cents(3_500_000),
          low: cents(3_200_000),
          high: cents(3_700_000),
          saleIds: ["s1"],
        },
        diligence: checklistWith(["notice_read", "restrictions_checked", "condition_assessed", "capital_ready"]),
        endsAt: new Date("2026-11-29T18:00:00.000Z"),
      },
      {
        id: "lot-b",
        currentBid: cents(3_400_000),
        fixedLimit: { isViable: true, maxBid: cents(3_700_000) },
        totalAtMaxBid: cents(4_200_000),
        marginAtMaxBid: cents(840_000),
        expectedHoldDays: 30,
        price: {
          kind: "comparables",
          level: "model",
          sameOrigin: false,
          confidence: "medium",
          n: 8,
          median: cents(3_750_000),
          low: cents(3_400_000),
          high: cents(4_000_000),
          saleIds: ["s2"],
        },
        diligence: checklistWith(["notice_read"]),
        endsAt: new Date("2026-11-29T14:00:00.000Z"),
      },
    ];

    const result = buildLotComparison(candidates, { now: NOW, budgetCents: cents(4_300_000) });

    const a = result.items.get("lot-a");
    const b = result.items.get("lot-b");
    expect(a?.room).toBe(cents(800_000));
    expect(a?.limitFit).toBe("comfortable");
    expect(a?.returnMetrics?.roiRatio).toBeCloseTo(0.2);
    expect(a?.returnMetrics?.monthlyRoiRatio).toBeCloseTo(0.1);
    expect(a?.budgetGap).toBe(cents(-200_000));

    expect(b?.room).toBe(cents(300_000));
    expect(b?.limitFit).toBe("above");
    expect(b?.returnMetrics?.monthlyRoiRatio).toBeCloseTo(0.2);
    expect(b?.budgetGap).toBe(cents(100_000));

    expect(result.fitsBudgetCount).toBe(1);
    expect([...result.highlights.bestRoomIds]).toEqual(["lot-a"]);
    expect([...result.highlights.lowestCapitalIds]).toEqual(["lot-b"]);
    expect([...result.highlights.bestMonthlyRoiIds]).toEqual(["lot-b"]);
    expect([...result.highlights.bestDiligenceIds]).toEqual(["lot-a"]);
    expect([...result.highlights.soonestClosingIds]).toEqual(["lot-b"]);
  });

  it("trata empates, lotes sem análise, inviáveis e encerramentos passados", () => {
    const candidates: LotCompareCandidate[] = [
      {
        id: "lot-1",
        currentBid: null,
        fixedLimit: null,
        totalAtMaxBid: null,
        marginAtMaxBid: null,
        expectedHoldDays: null,
        price: null,
        diligence: emptyDiligenceChecklist(),
        endsAt: new Date("2026-11-29T10:00:00.000Z"),
      },
      {
        id: "lot-2",
        currentBid: cents(2_000_000),
        fixedLimit: { isViable: false },
        totalAtMaxBid: cents(3_000_000),
        marginAtMaxBid: cents(300_000),
        expectedHoldDays: null,
        price: null,
        diligence: emptyDiligenceChecklist(),
        endsAt: new Date("2026-11-29T15:00:00.000Z"),
      },
    ];

    const result = buildLotComparison(candidates, { now: NOW, budgetCents: null });

    expect(result.fitsBudgetCount).toBeNull();
    expect(result.items.get("lot-1")?.limitComparison).toBe("unavailable");
    expect(result.items.get("lot-2")?.limitComparison).toBe("no_viable_bid");
    // Apenas 1 lote válido por critério ou empate em diligência → sem destaque artificial
    expect(result.highlights.bestRoomIds.size).toBe(0);
    expect(result.highlights.lowestCapitalIds.size).toBe(0);
    expect(result.highlights.bestMonthlyRoiIds.size).toBe(0);
    expect(result.highlights.bestTotalRoiIds.size).toBe(0);
    expect(result.highlights.bestDiligenceIds.size).toBe(0);
    expect(result.highlights.soonestClosingIds.size).toBe(0);
  });

  it("destaca ambos em caso de empate quando existe outro candidato pior", () => {
    const base: LotCompareCandidate = {
      id: "base",
      currentBid: cents(1_000_000),
      fixedLimit: { isViable: true, maxBid: cents(2_000_000) },
      totalAtMaxBid: cents(2_500_000),
      marginAtMaxBid: cents(500_000),
      expectedHoldDays: 30,
      price: null,
      diligence: checklistWith(["notice_read", "restrictions_checked", "condition_assessed", "capital_ready"]),
      endsAt: new Date("2026-11-29T16:00:00.000Z"),
    };

    const result = buildLotComparison(
      [
        { ...base, id: "a" },
        { ...base, id: "b" },
        {
          ...base,
          id: "c",
          currentBid: cents(1_800_000),
          totalAtMaxBid: cents(3_000_000),
          marginAtMaxBid: cents(300_000),
          diligence: emptyDiligenceChecklist(),
          endsAt: new Date("2026-11-29T18:00:00.000Z"),
        },
      ],
      { now: NOW },
    );

    expect([...result.highlights.bestRoomIds]).toEqual(["a", "b"]);
    expect([...result.highlights.lowestCapitalIds]).toEqual(["a", "b"]);
    expect([...result.highlights.bestMonthlyRoiIds]).toEqual(["a", "b"]);
    expect([...result.highlights.bestTotalRoiIds]).toEqual(["a", "b"]);
    expect([...result.highlights.bestDiligenceIds]).toEqual(["a", "b"]);
    expect([...result.highlights.soonestClosingIds]).toEqual(["a", "b"]);
  });
});
