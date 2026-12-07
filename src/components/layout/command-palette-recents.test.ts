import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getRecentsServerSnapshot,
  getRecentsSnapshot,
  MAX_RECENTS,
  RECENTS_STORAGE_KEY,
  recordRecent,
  subscribeRecents,
} from "./command-palette-recents";

function createFakeWindow() {
  const storage = new Map<string, string>();
  const target = new EventTarget();
  return {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
}

describe("command-palette-recents", () => {
  let fakeWindow: ReturnType<typeof createFakeWindow>;

  beforeEach(() => {
    fakeWindow = createFakeWindow();
    vi.stubGlobal("window", fakeWindow);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("retorna vazio no servidor e grava recentes com deduplicação e limite máximo", () => {
    expect(getRecentsServerSnapshot()).toEqual([]);

    const onUpdate = vi.fn();
    const unsubscribe = subscribeRecents(onUpdate);

    recordRecent({ href: "/leiloes", label: "Leilões" });
    recordRecent({ href: "/mercado", label: "Mercado" });
    recordRecent({ href: "/monitores", label: "Monitores" });
    recordRecent({ href: "/alertas", label: "Alertas" });
    recordRecent({ href: "/leiloes", label: "Leilões atualizado" });

    expect(onUpdate).toHaveBeenCalledTimes(5);
    const snapshot = getRecentsSnapshot();
    expect(snapshot).toHaveLength(MAX_RECENTS);
    expect(snapshot.map((item) => item.href)).toEqual(["/leiloes", "/alertas", "/monitores"]);
    unsubscribe();
  });

  it("filtra entradas malformadas do localStorage e tolera erros de acesso", () => {
    fakeWindow.localStorage.setItem(
      RECENTS_STORAGE_KEY,
      JSON.stringify([
        { href: "https://externo.com", label: "Fora" },
        { href: "/valido", label: "Válido" },
        { label: "Sem href" },
        null,
      ]),
    );
    expect(getRecentsSnapshot()).toEqual([{ href: "/valido", label: "Válido" }]);

    fakeWindow.localStorage.getItem = () => {
      throw new Error("QuotaExceeded");
    };
    fakeWindow.localStorage.setItem = () => {
      throw new Error("QuotaExceeded");
    };
    expect(getRecentsSnapshot()).toEqual([]);
    expect(() => recordRecent({ href: "/teste", label: "Teste" })).not.toThrow();
  });
});
