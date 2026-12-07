"use client";

export const RECENTS_STORAGE_KEY = "leilao.command-recents";
export const MAX_RECENTS = 3;

export type StoredRecent = { href: string; label: string; meta?: string };

const EMPTY_RECENTS: readonly StoredRecent[] = [];
const recentListeners = new Set<() => void>();
let cachedRecentsRaw: string | null = null;
let cachedRecentsParsed: readonly StoredRecent[] = EMPTY_RECENTS;

export function subscribeRecents(listener: () => void) {
  recentListeners.add(listener);
  function onStorage(event: StorageEvent) {
    if (event.key === RECENTS_STORAGE_KEY || event.key === null) {
      listener();
    }
  }
  window.addEventListener("storage", onStorage);
  return () => {
    recentListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function getRecentsSnapshot(): readonly StoredRecent[] {
  if (typeof window === "undefined") return EMPTY_RECENTS;
  try {
    const raw = window.localStorage.getItem(RECENTS_STORAGE_KEY);
    if (raw === cachedRecentsRaw) return cachedRecentsParsed;
    cachedRecentsRaw = raw;
    if (!raw) {
      cachedRecentsParsed = EMPTY_RECENTS;
      return cachedRecentsParsed;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedRecentsParsed = EMPTY_RECENTS;
      return cachedRecentsParsed;
    }
    cachedRecentsParsed = parsed
      .filter(
        (entry): entry is StoredRecent =>
          typeof entry === "object" &&
          entry !== null &&
          typeof (entry as StoredRecent).href === "string" &&
          (entry as StoredRecent).href.startsWith("/") &&
          typeof (entry as StoredRecent).label === "string",
      )
      .slice(0, MAX_RECENTS);
    return cachedRecentsParsed;
  } catch {
    return EMPTY_RECENTS;
  }
}

export function getRecentsServerSnapshot(): readonly StoredRecent[] {
  return EMPTY_RECENTS;
}

export function recordRecent(entry: StoredRecent) {
  try {
    const current = getRecentsSnapshot().filter((item) => item.href !== entry.href);
    const next = [entry, ...current].slice(0, MAX_RECENTS);
    const serialized = JSON.stringify(next);
    window.localStorage.setItem(RECENTS_STORAGE_KEY, serialized);
    cachedRecentsRaw = serialized;
    cachedRecentsParsed = next;
  } catch {
    // Modo privado ou quota excedida: segue sem persistir.
  }
  for (const listener of recentListeners) {
    listener();
  }
}
