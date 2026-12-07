import { describe, expect, it, vi } from "vitest";

import {
  getCommandOpenServerSnapshot,
  getCommandOpenSnapshot,
  setCommandPaletteOpen,
  subscribeCommandOpen,
  toggleCommandPaletteOpen,
} from "./command-palette-store";

describe("command-palette-store (open state)", () => {
  it("alterna o estado de abertura e notifica inscritos apenas quando o valor muda", () => {
    setCommandPaletteOpen(false);
    expect(getCommandOpenServerSnapshot()).toBe(false);
    expect(getCommandOpenSnapshot()).toBe(false);

    const listener = vi.fn();
    const unsubscribe = subscribeCommandOpen(listener);

    setCommandPaletteOpen(false);
    expect(listener).not.toHaveBeenCalled();

    setCommandPaletteOpen(true);
    expect(getCommandOpenSnapshot()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    toggleCommandPaletteOpen();
    expect(getCommandOpenSnapshot()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    toggleCommandPaletteOpen();
    expect(listener).toHaveBeenCalledTimes(2);
    setCommandPaletteOpen(false);
  });
});
