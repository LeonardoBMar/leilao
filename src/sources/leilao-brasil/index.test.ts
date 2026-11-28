import { describe, expect, it } from "vitest";

import { SUPORTE_LEILOES_IMAGE_ORIGIN } from "../image-origins";
import { listingContractProblems } from "../shared/contract";
import type { SourceHttp } from "../types";
import { LEILAO_BRASIL_BASE_URL, leilaoBrasilSource } from "./index";

const NOW = new Date("2026-11-28T15:00:00Z");

const HOME_HTML = `
  <section id="eventos">
    <a href="/eventos/leilao/450/leilao-sp">Leilão SP</a>
  </section>
`;

const AUCTION_HTML = `
  <a href="#/auditorio/450">Auditório</a>
  <article class="lote-main">
    <a href="/eventos/leilao/450/lote/9001/onix"><h3>Carros</h3></a>
  </article>
  <article class="lote-main">
    <a href="/eventos/leilao/450/lote/9002/casa"><h3>Imóveis</h3></a>
  </article>
`;

const LOT_HTML = `
  <html>
    <body>
      <strong>Comitente</strong><p>Tribunal de Justiça de SP</p>
      <h6>Descrição</h6>
      <p>Localização: Ribeirão Preto - SP<br>Cor: Prata<br>Chave: Sim</p>
      <img src="${SUPORTE_LEILOES_IMAGE_ORIGIN}/leilaobrasilcombr/bens/9001-1.jpg" />
      <img src="https://outro-site.example.com/ignorar.jpg" />
      <script>
        var lote = {
          "id": 9001,
          "numero": 12,
          "descricao": "CHEVROLET ONIX LT 1.0 2021/2022 FLEX",
          "status": 100,
          "dataFechamento": { "date": "2026-11-27 14:30:00.000000", "timezone": "America/Sao_Paulo" },
          "valorArremate": "38500.00",
          "valorLanceAtual": "38500.00",
          "totalLances": 14,
          "valorInicial": "22000.00",
          "valorMercado": "58000.00",
          "taxasCalculadas": [
            { "valor": "1925.00", "imposto": { "tipo": 1, "nome": "Comissão do Leiloeiro", "valor": "5" } },
            { "valor": "850.00", "imposto": { "tipo": 2, "nome": "Taxa Administrativa", "valor": "850" } }
          ],
          "leilao": {
            "id": 450,
            "codigo": "LB-450",
            "titulo": "Leilão Judicial SP",
            "data1": { "date": "2026-11-27 10:00:00.000000", "timezone": "America/Sao_Paulo" }
          }
        };
      </script>
    </body>
  </html>
`;

function mockHttp(responses: Record<string, string>): SourceHttp {
  return {
    async get(url) {
      const text = responses[url];
      return text === undefined ? { ok: false, status: 404, error: "not found" } : { ok: true, text };
    },
    async post() {
      return { ok: false, status: 405, error: "method not allowed" };
    },
  };
}

describe("leilaoBrasilSource", () => {
  it("descobre apenas lotes de veículos e monta URLs canônicas do Leilão Brasil", async () => {
    const http = mockHttp({
      [`${LEILAO_BRASIL_BASE_URL}/`]: HOME_HTML,
      [`${LEILAO_BRASIL_BASE_URL}/eventos/leilao/450/leilao?page=1`]: AUCTION_HTML,
    });
    const discovery = await leilaoBrasilSource.discover(http, NOW);
    expect(discovery.complete).toBe(true);
    expect(discovery.errors).toEqual([]);
    expect(discovery.listings).toEqual([
      {
        externalId: "9001",
        url: `${LEILAO_BRASIL_BASE_URL}/eventos/leilao/leilao/lote/9001/lote`,
        lastModified: null,
      },
    ]);
  });

  it("lê um lote vendido com fotos da pasta leilaobrasilcombr e cumpre o contrato comum", async () => {
    const http = mockHttp({
      [`${LEILAO_BRASIL_BASE_URL}/eventos/leilao/leilao/lote/9001/lote`]: LOT_HTML,
    });
    const outcome = await leilaoBrasilSource.fetchListing(http, "9001", NOW);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.value.externalId).toBe("9001");
    expect(outcome.value.status).toBe("sold");
    expect(outcome.value.currentBid).toBe(3_850_000);
    expect(outcome.value.location).toEqual({
      yardName: null,
      city: "Ribeirão Preto",
      state: "SP",
      address: null,
    });
    expect(outcome.value.vehicle.color).toBe("Prata");
    expect(outcome.value.vehicle.hasKey).toBe(true);
    expect(outcome.value.photoUrls).toEqual([`${SUPORTE_LEILOES_IMAGE_ORIGIN}/leilaobrasilcombr/bens/9001-1.jpg`]);
    expect(
      listingContractProblems(outcome.value, {
        externalId: "9001",
        url: `${LEILAO_BRASIL_BASE_URL}/eventos/leilao/leilao/lote/9001/lote`,
      }),
    ).toEqual([]);
  });

  it("declara supportsFinalPrice = true", () => {
    expect(leilaoBrasilSource.supportsFinalPrice).toBe(true);
  });
});
