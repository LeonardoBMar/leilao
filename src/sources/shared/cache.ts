import type { SourceHttp } from "../types";

/**
 * Cache de estado por execução preso à instância `SourceHttp` (WeakMap).
 * Evita vazar estado entre execuções e dispensa limpeza manual ao fim da coleta.
 */
export function createRunCache<T>(factory: () => T): (http: SourceHttp) => T {
  const byHttp = new WeakMap<SourceHttp, T>();
  return (http) => {
    const existing = byHttp.get(http);
    if (existing !== undefined) return existing;
    const created = factory();
    byHttp.set(http, created);
    return created;
  };
}
