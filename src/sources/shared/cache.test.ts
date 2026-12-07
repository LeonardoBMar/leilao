import { describe, expect, it } from "vitest";

import type { SourceHttp } from "../types";
import { createRunCache } from "./cache";

const fakeHttp = (): SourceHttp => ({
  get: async () => ({ ok: true, text: "" }),
  post: async () => ({ ok: true, text: "" }),
});

describe("createRunCache", () => {
  it("reutiliza a mesma instância para o mesmo SourceHttp e isola execuções distintas", () => {
    const getCache = createRunCache(() => new Map<string, number>());
    const run1 = fakeHttp();
    const run2 = fakeHttp();

    getCache(run1).set("a", 1);
    expect(getCache(run1).get("a")).toBe(1);
    expect(getCache(run2).has("a")).toBe(false);
  });
});
