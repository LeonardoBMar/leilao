import { describe, expect, it } from "vitest";

import type { RelistAppearance } from "@/domain/listings/relist";
import { cents } from "@/domain/money";

import { formatDaysAgo, formatRelistAppearanceSummary, relistCountBadge, relistCountLabel } from "./relist-labels";

function makeAppearance(overrides: Partial<RelistAppearance> = {}): RelistAppearance {
  return {
    listingId: "prev-1",
    url: "https://leilo.com.br/lote/prev-1",
    lotNumber: "018",
    auctionName: "Leilão SP 15/11",
    occurredAt: new Date("2026-11-15T14:00:00Z"),
    daysAgo: 14,
    status: "conditional",
    outcomeKind: "conditional_denied",
    lastBid: cents(42_000_00),
    minimumBid: cents(35_000_00),
    bidCount: 11,
    ...overrides,
  };
}

describe("relist-labels", () => {
  it("formata tempo relativo em pt-BR", () => {
    expect(formatDaysAgo(0)).toBe("hoje");
    expect(formatDaysAgo(1)).toBe("ontem");
    expect(formatDaysAgo(14)).toBe("há 14 dias");
  });

  it("formata contagens curta e por extenso", () => {
    expect(relistCountBadge(1)).toBe("1× antes");
    expect(relistCountBadge(3)).toBe("3× antes");
    expect(relistCountLabel(1)).toBe("1 aparição anterior");
    expect(relistCountLabel(2)).toBe("2 aparições anteriores");
  });

  it("formata resumo de condicional negado e sem lance com valor", () => {
    const conditional = formatRelistAppearanceSummary(makeAppearance());
    expect(conditional).toMatch(/^Condicional negado em R\$\s?42\.000,00 há 14 dias$/);

    const noBid = formatRelistAppearanceSummary(
      makeAppearance({
        status: "unsold",
        outcomeKind: "unsold_no_bid",
        lastBid: null,
        minimumBid: cents(35_000_00),
        daysAgo: 21,
      }),
    );
    expect(noBid).toMatch(/^Sem lance a R\$\s?35\.000,00 há 21 dias$/);

    const withBid = formatRelistAppearanceSummary(
      makeAppearance({
        status: "unsold",
        outcomeKind: "unsold_with_bid",
        lastBid: cents(38_000_00),
        daysAgo: 1,
      }),
    );
    expect(withBid).toMatch(/^Sem arrematação em R\$\s?38\.000,00 ontem$/);

    expect(
      formatRelistAppearanceSummary(
        makeAppearance({ status: "withdrawn", outcomeKind: "withdrawn", lastBid: null, daysAgo: 0 }),
      ),
    ).toBe("Retirado do pregão hoje");

    expect(
      formatRelistAppearanceSummary(
        makeAppearance({ status: "sold", outcomeKind: "sold_relisted", lastBid: cents(45_000_00), daysAgo: 18 }),
      ),
    ).toMatch(/^Constou vendido por R\$\s?45\.000,00 \(relistado\) há 18 dias$/);

    expect(
      formatRelistAppearanceSummary(
        makeAppearance({ status: "unknown", outcomeKind: "unknown", lastBid: null, daysAgo: 5 }),
      ),
    ).toBe("Encerrado sem desfecho há 5 dias");
  });
});
