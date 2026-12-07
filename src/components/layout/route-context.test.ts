import type { Route } from "next";
import { describe, expect, it } from "vitest";

import type { QuickJumpItem } from "./command-palette-store";
import { resolveLotBreadcrumb, resolveRouteContext } from "./route-context";

const LOT_ITEMS: readonly QuickJumpItem[] = [
  { href: "/lotes/abc" as Route, label: "Corolla XEi", meta: "lote 12 · Copart" },
  { href: "/lotes/sem-meta" as Route, label: "Civic EX" },
];

describe("resolveLotBreadcrumb", () => {
  it("extrai o identificador do lote em maiúsculas a partir de meta e retorna null quando ausente", () => {
    expect(resolveLotBreadcrumb("/lotes/abc", LOT_ITEMS)).toBe("LOTE 12");
    expect(resolveLotBreadcrumb("/lotes/abc/dossie", LOT_ITEMS)).toBe("LOTE 12");
    expect(resolveLotBreadcrumb("/lotes/sem-meta", LOT_ITEMS)).toBeNull();
    expect(resolveLotBreadcrumb("/lotes/outro", LOT_ITEMS)).toBeNull();
  });
});

describe("resolveRouteContext", () => {
  it("retorna null para pathname nulo ou desconhecido", () => {
    expect(resolveRouteContext(null, [])).toBeNull();
    expect(resolveRouteContext("/rota-inexistente", [])).toBeNull();
  });

  it("resolve preferências, sistema e todas as rotas da navegação principal", () => {
    expect(resolveRouteContext("/sistema/preferencias", [])).toMatchObject({
      section: "Preferências",
      sectionHref: "/sistema/preferencias",
      detail: null,
    });
    expect(resolveRouteContext("/sistema/preferencias/avancadas", [])).toMatchObject({
      section: "Preferências",
      detail: null,
    });
    expect(resolveRouteContext("/sistema", [])).toMatchObject({
      section: "Sistema",
      sectionHref: "/sistema",
      detail: "Coleta",
    });
    expect(resolveRouteContext("/sistema/fipe", [])).toMatchObject({
      section: "Sistema",
      detail: "Correções FIPE",
    });

    const cases: Array<[string, { section: string; detail: string | null; detailMono?: boolean }]> = [
      ["/dashboard", { section: "Início", detail: null }],
      ["/leiloes", { section: "Leilões", detail: "Catálogo" }],
      ["/leiloes/veiculos", { section: "Leilões", detail: "Todos os veículos" }],
      ["/leiloes/123", { section: "Leilões", detail: "Leilão do catálogo" }],
      ["/minhas-analises", { section: "Minhas análises", detail: "Todos os lotes" }],
      ["/minhas-analises/comparar", { section: "Minhas análises", detail: "Comparar lotes" }],
      ["/minhas-analises/leiloes/novo", { section: "Minhas análises", detail: "Novo leilão" }],
      ["/minhas-analises/leiloes/1/lotes/novo", { section: "Minhas análises", detail: "Novo lote" }],
      ["/lotes/abc/editar", { section: "Minhas análises", detail: "Editar" }],
      ["/minhas-analises/leiloes/1", { section: "Minhas análises", detail: "Leilão" }],
      ["/lotes/abc", { section: "Minhas análises", detail: "LOTE 12", detailMono: true }],
      ["/lotes/sem-meta", { section: "Minhas análises", detail: "Ficha do lote", detailMono: false }],
      ["/analise/abc", { section: "Minhas análises", detail: "Análise financeira" }],
      ["/alertas", { section: "Alertas", detail: "Novos lotes" }],
      ["/monitores", { section: "Monitores", detail: null }],
      ["/monitores/novo", { section: "Monitores", detail: "Novo monitor" }],
      ["/monitores/42", { section: "Monitores", detail: "Editar monitor" }],
      ["/mercado", { section: "Mercado", detail: "Avaliar" }],
      ["/mercado/panorama", { section: "Mercado", detail: "Panorama" }],
      ["/mercado/calibracao", { section: "Mercado", detail: "Calibração" }],
    ];

    for (const [path, expected] of cases) {
      expect(resolveRouteContext(path, LOT_ITEMS)).toMatchObject(expected);
    }
  });
});
