import { describe, expect, it } from "vitest";

import { cents } from "@/domain/money";

import { extractStructuredMeta } from "./structured-meta";

describe("extractStructuredMeta", () => {
  it("retorna estrutura vazia quando o conteúdo não tem HTML", () => {
    expect(extractStructuredMeta("FIAT UNO 2020")).toEqual({
      title: null,
      description: null,
      brand: null,
      model: null,
      modelYear: null,
      mileageKm: null,
      priceCents: null,
      url: null,
    });
  });

  it("extrai OpenGraph e fallback de <title> ignorando URL inválida", () => {
    const html = `
      <html>
        <head>
          <meta property="og:title" content="HYUNDAI HB20 2023" />
          <meta name="description" content="Lote completo" />
          <meta property="og:url" content="javascript:alert(1)" />
        </head>
      </html>
    `;
    expect(extractStructuredMeta(html)).toMatchObject({
      title: "HYUNDAI HB20 2023",
      description: "Lote completo",
      url: null,
    });
  });

  it("extrai veículo via JSON-LD @graph, preço numérico e odômetro, ignorando tipo incompatível e JSON quebrado", () => {
    const html = `
      <script type="application/ld+json">{quebrado</script>
      <script type="application/ld+json">{"@type":"Organization","name":"Leiloeira"}</script>
      <script type="application/ld+json">
        {
          "@graph": [
            {
              "@type": ["Vehicle", "Product"],
              "name": "TOYOTA COROLLA XEI",
              "description": "Revisado &amp; pronto",
              "brand": { "name": "Toyota" },
              "model": "Corolla XEi",
              "vehicleModelDate": 2021,
              "mileageFromOdometer": { "value": 45200 },
              "offers": [{ "price": 82500.5 }]
            }
          ]
        }
      </script>
    `;
    expect(extractStructuredMeta(html)).toEqual({
      title: "TOYOTA COROLLA XEI",
      description: "Revisado & pronto",
      brand: "Toyota",
      model: "Corolla XEi",
      modelYear: 2021,
      mileageKm: 45_200,
      priceCents: cents(8_250_050),
      url: null,
    });
  });
});
