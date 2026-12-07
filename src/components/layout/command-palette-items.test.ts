import type { Route } from "next";
import { describe, expect, it } from "vitest";

import { buildCommandPaletteItems, findStaticDestination } from "./command-palette-items";

describe("command-palette-items", () => {
  it("oculta rotas administrativas para usuário comum preservando Preferências", () => {
    const result = buildCommandPaletteItems({
      query: "sistema",
      isAdmin: false,
      recents: [
        { href: "/sistema/fipe", label: "Correções FIPE" },
        { href: "/sistema/preferencias", label: "Preferências" },
      ],
      quickItems: [],
    });

    expect(result.items.some((item) => item.href === "/sistema" || item.href === "/sistema/fipe")).toBe(false);

    const emptyNonAdmin = buildCommandPaletteItems({
      query: "",
      isAdmin: false,
      recents: [
        { href: "/sistema/fipe", label: "Correções FIPE" },
        { href: "/sistema/preferencias", label: "Preferências" },
      ],
      quickItems: [],
    });
    expect(emptyNonAdmin.items.some((item) => item.href === "/sistema/fipe")).toBe(false);
    expect(emptyNonAdmin.items.some((item) => item.href === "/sistema/preferencias")).toBe(true);
  });

  it("deduplica recentes, limita acompanhados padrão a 4 e mantém índices contíguos", () => {
    const quickItems = Array.from({ length: 6 }, (_, index) => ({
      href: `/lotes/${index}` as Route,
      label: `Lote ${index}`,
    }));
    const result = buildCommandPaletteItems({
      query: "",
      isAdmin: true,
      recents: [
        { href: "/leiloes", label: "Leilões do catálogo" },
        { href: "/lotes/0", label: "Lote 0" },
      ],
      quickItems,
    });

    const recentGroup = result.groupedItems.find((bucket) => bucket.group === "Recentes");
    const followedGroup = result.groupedItems.find((bucket) => bucket.group === "Acompanhando");
    expect(recentGroup?.entries.map((entry) => entry.item.href)).toEqual(["/leiloes", "/lotes/0"]);
    expect(followedGroup?.entries).toHaveLength(4);
    expect(followedGroup?.entries.map((entry) => entry.item.href)).not.toContain("/lotes/0");
    expect(result.items.filter((item) => item.href === "/leiloes")).toHaveLength(1);

    const flatEntries = result.groupedItems.flatMap((bucket) => bucket.entries);
    expect(flatEntries.map((entry) => entry.index).sort((a, b) => a - b)).toEqual(
      result.items.map((_, index) => index),
    );
    for (const entry of flatEntries) {
      expect(result.items[entry.index]).toBe(entry.item);
    }
  });

  it("filtra sem acento, inclui rotas admin para ADMIN e adiciona ações de busca com >= 2 caracteres", () => {
    const shortQuery = buildCommandPaletteItems({
      query: "a",
      isAdmin: true,
      recents: [],
      quickItems: [],
    });
    expect(shortQuery.items.some((item) => item.group === "Buscar")).toBe(false);

    const search = buildCommandPaletteItems({
      query: "calibracao",
      isAdmin: true,
      recents: [],
      quickItems: [],
    });
    expect(search.items.some((item) => item.href === "/mercado/calibracao")).toBe(true);
    expect(search.items.filter((item) => item.group === "Buscar")).toHaveLength(2);

    const systemQuery = buildCommandPaletteItems({
      query: "coleta",
      isAdmin: true,
      recents: [],
      quickItems: [],
    });
    expect(systemQuery.items.some((item) => item.href === "/sistema")).toBe(true);
    expect(findStaticDestination("/mercado/panorama")?.label).toBe("Mercado — Panorama");
  });
});
