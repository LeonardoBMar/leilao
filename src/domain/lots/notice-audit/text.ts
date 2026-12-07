import { type Bps, bps, type Cents, parseFlexibleBRL } from "@/domain/money";

import type { NoticeFinding, NoticeFindingCategory, NoticeFindingSeverity } from "./types";

const MAX_EXCERPT_HALF = 95;
const MAX_NOTICE_MONEY_CENTS = 50_000_000;
const MAX_COMMISSION_PCT = 30;

export type PreparedText = {
  clean: string;
  folded: string;
  /** Mapeia cada índice de `folded` para o índice correspondente em `clean` (evita drift com Unicode). */
  cleanIndexAt: number[];
};

export type FindingAdder = (
  id: string,
  category: NoticeFindingCategory,
  severity: NoticeFindingSeverity,
  title: string,
  summary: string,
  match: RegExpExecArray,
) => void;

export function prepareText(rawText: string): PreparedText {
  const clean = rawText.normalize("NFC").replace(/\s+/g, " ").trim();
  const foldedChars: string[] = [];
  const cleanIndexAt: number[] = [];

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i] ?? "";
    const normalized = ch
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    for (let j = 0; j < normalized.length; j += 1) {
      foldedChars.push(normalized[j] ?? "");
      cleanIndexAt.push(i);
    }
  }

  return { clean, folded: foldedChars.join(""), cleanIndexAt };
}

export function buildExcerpt(prepared: PreparedText, foldedStart: number, foldedLength: number): string {
  const { clean, cleanIndexAt } = prepared;
  const cleanStart = cleanIndexAt[foldedStart] ?? 0;
  const foldedEnd = Math.min(cleanIndexAt.length - 1, foldedStart + Math.max(0, foldedLength - 1));
  const cleanEnd = (cleanIndexAt[foldedEnd] ?? clean.length - 1) + 1;

  const start = Math.max(0, cleanStart - MAX_EXCERPT_HALF);
  const end = Math.min(clean.length, cleanEnd + MAX_EXCERPT_HALF);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

export function parsePercentToBps(raw: string): Bps | null {
  const numeric = Number(raw.replace(",", "."));
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > MAX_COMMISSION_PCT) return null;
  return bps(Math.round(numeric * 100));
}

export function parseMoneyValue(raw: string): Cents | null {
  const trimmed = raw.replace(/[.,;:]+$/, "");
  const value = parseFlexibleBRL(trimmed);
  if (value === null || value <= 0 || value > MAX_NOTICE_MONEY_CENTS) return null;
  return value;
}

export function createFindingAdder(prepared: PreparedText, findings: Map<string, NoticeFinding>): FindingAdder {
  return (id, category, severity, title, summary, match) => {
    if (findings.has(id)) return;
    findings.set(id, {
      id,
      category,
      severity,
      title,
      summary,
      excerpt: buildExcerpt(prepared, match.index, match[0].length),
    });
  };
}
