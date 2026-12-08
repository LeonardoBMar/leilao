import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { cents } from "@/domain/money";

import type { ListingListItem } from "../types";
import { ListingCard } from "./listing-card";

vi.mock("./add-to-tracker-button", () => ({
  AddToTrackerButton: ({
    listingId,
    mode = "stay",
    label,
  }: {
    listingId: string;
    mode?: "stay" | "open";
    label?: string;
  }) => (
    <button type="button" data-listing-id={listingId} data-mode={mode}>
      {label ?? (mode === "open" ? "Analisar agora" : "Adicionar à análise")}
    </button>
  ),
}));

vi.mock("next/image", () => ({
  default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => (
    // eslint-disable-next-line @next/next/no-img-element -- Mock leve para testar HTML estático no Node.
    <img src={src} alt={alt} className={className} />
  ),
}));

function makeListing(overrides: Partial<ListingListItem> = {}): ListingListItem {
  return {
    id: "listing-1",
    sourceName: "Sodré Santoro",
    url: "https://example.com/lot/1",
    lotNumber: "015",
    title: "Chevrolet Onix LT",
    modelYear: 2022,
    mileageKm: 42_000,
    fuel: "Flex",
    recoveryType: "Financeira",
    damageLevel: "small",
    conditionFlags: ["prior_claim"],
    inspection: "approved",
    inspectionNotes: "Ok",
    city: "São Paulo",
    state: "SP",
    distanceKm: 18.4,
    auctionName: "Leilão SP",
    endsAt: new Date("2026-12-10T15:00:00Z"),
    status: "open",
    currentBid: cents(3_500_000),
    minimumBid: cents(3_000_000),
    bidCount: 4,
    finalBid: null,
    marketValue: cents(5_000_000),
    marketValueOrigin: "fipe_version",
    marketValueRefMonth: new Date("2026-12-01T00:00:00Z"),
    photoUrl: "https://example.com/foto.jpg",
    trackable: true,
    trackedLotId: null,
    estimate: {
      price: {
        kind: "comparables",
        level: "model",
        sameOrigin: false,
        low: cents(3_800_000),
        median: cents(4_200_000),
        high: cents(4_500_000),
        n: 12,
        confidence: "high",
        saleIds: [],
      },
      limit: { kind: "estimated", maxBid: cents(4_400_000), n: 3, marketValueFrom: "listing" },
      fit: "comfortable",
    },
    relist: null,
    ...overrides,
  };
}

describe("ListingCard", () => {
  it("renderiza cartão completo aberto com estimativa, condição, foto e ação de adicionar", () => {
    const html = renderToStaticMarkup(
      <ListingCard item={makeListing()} header={<p>Alerta novo</p>} footer={<p>Rodapé</p>} />,
    );

    expect(html).toContain("Chevrolet Onix LT");
    expect(html).toContain("2022");
    expect(html).toContain("Lote 015");
    expect(html).toContain("Aberto");
    expect(html).toContain("Lance atual");
    expect(html).toContain("Pequena monta");
    expect(html).toContain("Sinistro");
    expect(html).toContain("Laudo aprovado");
    expect(html).toContain("Cabe com folga");
    expect(html).toContain("São Paulo/SP");
    expect(html).toContain("18 km");
    expect(html).toContain("Adicionar à análise");
    expect(html).toContain("Inspecionar");
    expect(html).toContain("Alerta novo");
    expect(html).toContain("Rodapé");
  });

  it("renderiza estado encerrado sem fotos, sem condição e com link para lote acompanhado", () => {
    const html = renderToStaticMarkup(
      <ListingCard
        item={makeListing({
          status: "sold",
          currentBid: null,
          minimumBid: null,
          finalBid: cents(4_100_000),
          photoUrl: null,
          damageLevel: null,
          conditionFlags: [],
          inspection: null,
          trackedLotId: "lot-9",
          estimate: {
            price: { kind: "insufficient", comparables: 2, needed: 5 },
            limit: { kind: "insufficient", analyses: 1, needed: 3 },
            fit: null,
          },
        })}
      />,
    );

    expect(html).toContain("Sem fotos");
    expect(html).toContain("Lance final");
    expect(html).toContain("Sem base (2/5)");
    expect(html).toContain("Sem limite");
    expect(html).toContain("Ver minha análise");
    expect(html).toContain('href="/lotes/lot-9"');
    expect(html).not.toContain("Condição informada pelo leiloeiro");
  });

  it("renderiza variante compact com folga estimada, acima do limite e botão de abrir direto", () => {
    const comfortableHtml = renderToStaticMarkup(<ListingCard item={makeListing()} compact />);
    expect(comfortableHtml).toContain("Folga est.");
    expect(comfortableHtml).toContain("Limite (3 análises)");
    expect(comfortableHtml).toContain("Analisar agora");
    expect(comfortableHtml).toContain("Inspecionar Chevrolet Onix LT 2022");

    const aboveHtml = renderToStaticMarkup(
      <ListingCard
        compact
        item={makeListing({
          photoUrl: null,
          estimate: {
            price: {
              kind: "market_ratio",
              ratio: { low: 0.7, median: 0.8, high: 0.9 },
              median: cents(4_600_000),
              low: cents(4_200_000),
              high: cents(5_000_000),
              confidence: "low",
              n: 8,
            },
            limit: { kind: "defaults", maxBid: cents(4_100_000), analyses: 1, needed: 3 },
            fit: "above",
          },
        })}
      />,
    );
    expect(aboveHtml).toContain("Acima est.");
    expect(aboveHtml).toContain("Limite (padrão)");
    expect(aboveHtml).toContain("Provável acima do limite");
  });
});
