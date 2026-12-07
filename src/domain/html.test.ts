import { describe, expect, it } from "vitest";

import { decodeHtmlEntities, extractJsonLd, stripHtmlToText } from "./html";

describe("decodeHtmlEntities", () => {
  it("decodifica acentos combinatórios, ordinais, espaço e entidades numéricas", () => {
    expect(decodeHtmlEntities("1&ordf; Pra&ccedil;a &Agrave;s 10h &middot; 2&ordm; Lote 25&deg;&nbsp;C")).toBe(
      "1ª Praça Às 10h &middot; 2º Lote 25° C",
    );
    expect(decodeHtmlEntities("&#x46;&#73;&#65;&#84; &amp; &lt;Cia&gt; &quot;OK&quot; &apos;s&apos;")).toBe(
      "FIAT & <Cia> \"OK\" 's'",
    );
  });

  it("preserva entidades desconhecidas e códigos numéricos inválidos", () => {
    expect(decodeHtmlEntities("&desconhecida; &#0; &#x110000;")).toBe("&desconhecida; &#0; &#x110000;");
  });
});

describe("stripHtmlToText", () => {
  it("decodifica texto puro sem tags e remove scripts/styles normais ou truncados", () => {
    expect(stripHtmlToText("Texto &Agrave;s 10h")).toBe("Texto Às 10h");

    const html = `
      <style>body { color: red; }</style>
      <script>window.__DATA__ = { secret: 1 };</script>
      <div><p>FIAT UNO</p>
      <p>2020 &amp; 1&ordf; parcela</p></div>
      <script>truncado sem fechamento
    `;
    expect(stripHtmlToText(html)).toBe("FIAT UNO \n 2020 & 1ª parcela");

    expect(stripHtmlToText("<p>Ok</p><style>truncado")).toBe("Ok");
  });
});

describe("extractJsonLd", () => {
  it("extrai objeto único, achata arrays e ignora JSON inválido", () => {
    const html = `
      <script type="application/ld+json">{"@type":"Vehicle","name":"Gol"}</script>
      <script type='application/ld+json'>[{"@type":"Product"},{"@type":"Car"}]</script>
      <script type="application/ld+json">{invalido</script>
    `;
    expect(extractJsonLd(html)).toEqual([
      { "@type": "Vehicle", name: "Gol" },
      { "@type": "Product" },
      { "@type": "Car" },
    ]);
  });
});
