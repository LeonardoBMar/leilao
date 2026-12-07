import { type Bps, bps } from "@/domain/money";

import type { AuctioneerProfile, ImportParserId } from "./types";

export const AUCTIONEER_PROFILES: readonly AuctioneerProfile[] = [
  {
    id: "copart",
    name: "Copart Brasil",
    hosts: ["copart.com.br"],
    textPatterns: [/\bcopart\b/i],
    defaultCommissionBps: bps(500),
  },
  {
    id: "sodre",
    name: "Sodré Santoro",
    hosts: ["sodresantoro.com.br"],
    textPatterns: [/\bsodre\s+santoro\b/i],
    defaultCommissionBps: bps(500),
  },
  {
    id: "freitas",
    name: "Freitas Leiloeiro",
    hosts: ["freitasleiloeiro.com.br"],
    textPatterns: [/\bfreitas\s+leiloeiro\b/i],
    defaultCommissionBps: bps(500),
  },
  {
    id: "milan",
    name: "Milan Leilões",
    hosts: ["milanleiloes.com.br"],
    textPatterns: [/\bmilan\s+leiloes\b/i],
    defaultCommissionBps: bps(500),
  },
  {
    id: "loop",
    name: "Loop Leilões",
    hosts: ["loopleiloes.com.br", "loopbrasil.com"],
    textPatterns: [/\bloop\s+(?:leiloes|brasil)\b/i],
    defaultCommissionBps: bps(500),
  },
  {
    id: "vip",
    name: "VIP Leilões",
    hosts: ["vipleiloes.com.br"],
    textPatterns: [/\bvip\s+leiloes\b/i],
    defaultCommissionBps: bps(500),
  },
  {
    id: "palacio",
    name: "Palácio dos Leilões",
    hosts: ["palaciodosleiloes.com.br"],
    textPatterns: [/\bpalacio\s+dos\s+leiloes\b/i],
    defaultCommissionBps: bps(500),
  },
];

export const CAR_BRANDS: ReadonlyArray<{ canonical: string; aliases: readonly string[] }> = [
  { canonical: "FIAT", aliases: ["FIAT"] },
  { canonical: "VOLKSWAGEN", aliases: ["VOLKSWAGEN", "VW"] },
  { canonical: "CHEVROLET", aliases: ["CHEVROLET", "GM", "GM - CHEVROLET"] },
  { canonical: "FORD", aliases: ["FORD"] },
  { canonical: "TOYOTA", aliases: ["TOYOTA"] },
  { canonical: "HONDA", aliases: ["HONDA"] },
  { canonical: "HYUNDAI", aliases: ["HYUNDAI"] },
  { canonical: "RENAULT", aliases: ["RENAULT"] },
  { canonical: "NISSAN", aliases: ["NISSAN"] },
  { canonical: "JEEP", aliases: ["JEEP"] },
  { canonical: "PEUGEOT", aliases: ["PEUGEOT"] },
  { canonical: "CITROEN", aliases: ["CITROEN", "CITROËN"] },
  { canonical: "MITSUBISHI", aliases: ["MITSUBISHI"] },
  { canonical: "KIA", aliases: ["KIA", "KIA MOTORS"] },
  { canonical: "BYD", aliases: ["BYD"] },
  { canonical: "CAOA CHERY", aliases: ["CAOA CHERY", "CHERY"] },
  { canonical: "BMW", aliases: ["BMW"] },
  { canonical: "MERCEDES-BENZ", aliases: ["MERCEDES-BENZ", "MERCEDES", "M.BENZ"] },
  { canonical: "AUDI", aliases: ["AUDI"] },
  { canonical: "VOLVO", aliases: ["VOLVO"] },
  { canonical: "RAM", aliases: ["RAM"] },
  { canonical: "SUZUKI", aliases: ["SUZUKI"] },
  { canonical: "LAND ROVER", aliases: ["LAND ROVER"] },
  { canonical: "SUBARU", aliases: ["SUBARU"] },
  { canonical: "JAC", aliases: ["JAC"] },
  { canonical: "GWM", aliases: ["GWM", "HAVAL"] },
];

export const MOTO_BRANDS: ReadonlyArray<{ canonical: string; aliases: readonly string[] }> = [
  { canonical: "YAMAHA", aliases: ["YAMAHA"] },
  { canonical: "KAWASAKI", aliases: ["KAWASAKI"] },
  { canonical: "TRIUMPH", aliases: ["TRIUMPH"] },
  { canonical: "HARLEY-DAVIDSON", aliases: ["HARLEY-DAVIDSON", "HARLEY"] },
  { canonical: "DAFRA", aliases: ["DAFRA"] },
  { canonical: "HAOJUE", aliases: ["HAOJUE"] },
  { canonical: "ROYAL ENFIELD", aliases: ["ROYAL ENFIELD"] },
  { canonical: "SHINERAY", aliases: ["SHINERAY"] },
  { canonical: "BAJAJ", aliases: ["BAJAJ"] },
  { canonical: "DUCATI", aliases: ["DUCATI"] },
];

export const ALL_BRANDS = [...CAR_BRANDS, ...MOTO_BRANDS];

export const MOTO_MODEL_HINTS =
  /\b(?:cg\s*\d+|biz|bros|xre|cb\s*\d+|twister|pcx|nmax|fazer|factor|lander|crosser|mt-?0\d|ninja|z\d{3}|titan|fan\s*\d+|pop\s*\d+|motocicleta|moto)\b/i;

export function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function normalizeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function detectAuctioneer(
  url: string | null,
  foldedText: string,
): {
  parserId: ImportParserId;
  auctioneer: string;
  defaultCommissionBps: Bps | null;
} {
  if (url) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      for (const profile of AUCTIONEER_PROFILES) {
        if (profile.hosts.some((candidate) => host === candidate || host.endsWith(`.${candidate}`))) {
          return { parserId: profile.id, auctioneer: profile.name, defaultCommissionBps: profile.defaultCommissionBps };
        }
      }
    } catch {
      // ignore
    }
  }

  for (const profile of AUCTIONEER_PROFILES) {
    if (profile.textPatterns.some((pattern) => pattern.test(foldedText))) {
      return { parserId: profile.id, auctioneer: profile.name, defaultCommissionBps: profile.defaultCommissionBps };
    }
  }

  if (url) {
    try {
      const host = new URL(url).hostname.replace(/^www\./i, "");
      return { parserId: "generic", auctioneer: host, defaultCommissionBps: null };
    } catch {
      // ignore
    }
  }

  return { parserId: "generic", auctioneer: "Leiloeiro externo", defaultCommissionBps: null };
}

export function findBrand(text: string): { brand: string; matchedToken: string; index: number } | null {
  const upper = fold(text).toUpperCase();
  for (const entry of ALL_BRANDS) {
    for (const alias of entry.aliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = new RegExp(`\\b${escaped}\\b`, "i").exec(upper);
      if (match) {
        return { brand: entry.canonical, matchedToken: alias, index: match.index };
      }
    }
  }
  return null;
}
