import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getSidebarServerSnapshot, getSidebarSnapshot, setSidebarCollapsed, subscribeSidebar } from "./sidebar-store";

function createFakeWindow() {
  const storage = new Map<string, string>();
  const target = new EventTarget();
  return {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
}

describe("sidebar-store", () => {
  let fakeWindow: ReturnType<typeof createFakeWindow>;

  beforeEach(() => {
    fakeWindow = createFakeWindow();
    vi.stubGlobal("window", fakeWindow);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("persiste o estado recolhido, notifica inscritos locais e reage ao evento storage", () => {
    expect(getSidebarServerSnapshot()).toBe(false);
    expect(getSidebarSnapshot()).toBe(false);

    const listener = vi.fn();
    const unsubscribe = subscribeSidebar(listener);

    setSidebarCollapsed(true);
    expect(getSidebarSnapshot()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    setSidebarCollapsed(false);
    expect(getSidebarSnapshot()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    const storageEvent = new Event("storage") as Event & { key: string | null };
    storageEvent.key = "leilao.sidebar-collapsed";
    fakeWindow.dispatchEvent(storageEvent);
    expect(listener).toHaveBeenCalledTimes(3);

    const unrelatedEvent = new Event("storage") as Event & { key: string | null };
    unrelatedEvent.key = "other.key";
    fakeWindow.dispatchEvent(unrelatedEvent);
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribe();
  });

  it("retorna false e não falha quando localStorage lança exceção", () => {
    fakeWindow.localStorage.getItem = () => {
      throw new Error("SecurityError");
    };
    fakeWindow.localStorage.setItem = () => {
      throw new Error("QuotaExceededError");
    };

    expect(getSidebarSnapshot()).toBe(false);
    expect(() => setSidebarCollapsed(true)).not.toThrow();
  });
});
