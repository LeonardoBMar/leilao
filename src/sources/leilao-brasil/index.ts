import { createSuporteLeiloesSource } from "../leiloes-pb";
import type { SourceAdapter } from "../types";

export const LEILAO_BRASIL_BASE_URL = "https://www.leilaobrasil.com.br";
export const LEILAO_BRASIL_NAME = "Leilão Brasil";

/**
 * Leilão Brasil (leilaobrasil.com.br, plataforma Suporte Leilões): compartilha o motor de leitura do Leilões PB
 * (docs/FONTES-PENDENTES.md #12, D-99). Atua em Ribeirão Preto/SP, Campinas/SP e interior paulista, com preço final
 * preservado após o pregão.
 */
export const leilaoBrasilSource: SourceAdapter = createSuporteLeiloesSource({
  id: "leilao-brasil",
  name: LEILAO_BRASIL_NAME,
  baseUrl: LEILAO_BRASIL_BASE_URL,
  photoFolder: "leilaobrasilcombr",
  supportsFinalPrice: true,
});
