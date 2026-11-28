import { describe, expect, it } from "vitest";

import { cents } from "@/domain/money";

import { detectAuctionDayNotification, formatLiveCountdown, isEndingToday, saoPauloDateKey } from "./auction-day";

describe("saoPauloDateKey & isEndingToday", () => {
  it("usa o dia civil de America/Sao_Paulo mesmo perto da meia-noite UTC", () => {
    // 2026-11-28T23:30:00-03:00 == 2026-11-29T02:30:00Z
    const now = new Date("2026-11-29T01:00:00Z"); // 22:00 BRT de 28/11
    const sameBrDay = new Date("2026-11-29T02:30:00Z"); // 23:30 BRT de 28/11
    const nextBrDay = new Date("2026-11-29T04:00:00Z"); // 01:00 BRT de 29/11
    const past = new Date("2026-11-29T00:30:00Z");

    expect(saoPauloDateKey(now)).toBe("2026-11-28");
    expect(isEndingToday(sameBrDay, now)).toBe(true);
    expect(isEndingToday(nextBrDay, now)).toBe(false);
    expect(isEndingToday(past, now)).toBe(false);
    expect(isEndingToday(null, now)).toBe(false);
  });
});

describe("formatLiveCountdown", () => {
  const now = new Date("2026-11-28T15:00:00Z");

  it("formata horas, minutos, segundos e encerrado com flag de urgência <= 30 min", () => {
    expect(formatLiveCountdown(new Date("2026-11-28T17:05:00Z"), now)).toEqual({
      text: "2h 05m",
      urgent: false,
      ended: false,
    });
    expect(formatLiveCountdown(new Date("2026-11-28T15:45:00Z"), now)).toEqual({
      text: "45m 00s",
      urgent: false,
      ended: false,
    });
    expect(formatLiveCountdown(new Date("2026-11-28T15:20:15Z"), now)).toEqual({
      text: "20m 15s",
      urgent: true,
      ended: false,
    });
    expect(formatLiveCountdown(new Date("2026-11-28T15:00:42Z"), now)).toEqual({
      text: "42s",
      urgent: true,
      ended: false,
    });
    expect(formatLiveCountdown(new Date("2026-11-28T14:59:59Z"), now)).toEqual({
      text: "Encerrado",
      urgent: false,
      ended: true,
    });
  });
});

describe("detectAuctionDayNotification", () => {
  const now = new Date("2026-11-28T15:00:00Z");

  it("dispara over_limit quando o lance cruza acima do limite", () => {
    const alert = detectAuctionDayNotification(
      {
        id: "lot-1",
        label: "Chevrolet Onix 2022",
        endsAt: new Date("2026-11-28T18:00:00Z"),
        currentBid: cents(4_100_000),
        maxBid: cents(4_000_000),
      },
      cents(3_900_000),
      now,
    );
    expect(alert?.kind).toBe("over_limit");
    expect(alert?.key).toBe("lot-1:over_limit:4100000");

    // Não repete se o lance anterior já estava acima do limite
    expect(
      detectAuctionDayNotification(
        {
          id: "lot-1",
          label: "Chevrolet Onix 2022",
          endsAt: new Date("2026-11-28T18:00:00Z"),
          currentBid: cents(4_200_000),
          maxBid: cents(4_000_000),
        },
        cents(4_100_000),
        now,
      ),
    ).toBeNull();
  });

  it("dispara closing_soon nos últimos 30 min quando dentro do limite", () => {
    const alert = detectAuctionDayNotification(
      {
        id: "lot-2",
        label: "Fiat Strada 2021",
        endsAt: new Date("2026-11-28T15:25:00Z"),
        currentBid: cents(3_500_000),
        maxBid: cents(4_000_000),
      },
      cents(3_500_000),
      now,
    );
    expect(alert?.kind).toBe("closing_soon");
    expect(alert?.title).toContain("~25 min");
  });

  it("não dispara fora da janela de 30 min e abaixo do limite", () => {
    expect(
      detectAuctionDayNotification(
        {
          id: "lot-3",
          label: "VW Gol 2020",
          endsAt: new Date("2026-11-28T17:00:00Z"),
          currentBid: cents(2_500_000),
          maxBid: cents(3_000_000),
        },
        cents(2_500_000),
        now,
      ),
    ).toBeNull();
  });
});
