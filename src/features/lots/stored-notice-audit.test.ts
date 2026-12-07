import { describe, expect, it } from "vitest";

import { bps, cents } from "@/domain/money";

import { parseStoredNoticeAudit } from "./stored-notice-audit";

describe("parseStoredNoticeAudit", () => {
  it("valida JSONB bem formado, converte Cents/Bps e recalcula contagens", () => {
    const parsed = parseStoredNoticeAudit({
      auditedAt: "2026-10-01T12:00:00.000Z",
      sourceLabel: "edital.pdf",
      result: {
        findings: [
          { id: "f1", category: "debts", severity: "critical", title: "IPVA", summary: "s", excerpt: "e" },
          { id: "f2", category: "fees", severity: "warning", title: "Taxa", summary: "s", excerpt: "e" },
          { id: "f3", category: "deadlines", severity: "info", title: "Prazo", summary: "s", excerpt: "e" },
        ],
        extractedFees: {
          commissionRateBps: 500,
          adminFeesCents: 120_000,
          debtsCapCents: null,
          dailyStorageCents: 4_500,
          paymentDeadlineHours: 24,
          documentDeadlineDays: 10,
        },
      },
    });

    expect(parsed).toEqual({
      auditedAt: "2026-10-01T12:00:00.000Z",
      sourceLabel: "edital.pdf",
      result: {
        findings: [
          { id: "f1", category: "debts", severity: "critical", title: "IPVA", summary: "s", excerpt: "e" },
          { id: "f2", category: "fees", severity: "warning", title: "Taxa", summary: "s", excerpt: "e" },
          { id: "f3", category: "deadlines", severity: "info", title: "Prazo", summary: "s", excerpt: "e" },
        ],
        extractedFees: {
          commissionRateBps: bps(500),
          adminFeesCents: cents(120_000),
          debtsCapCents: null,
          dailyStorageCents: cents(4_500),
          paymentDeadlineHours: 24,
          documentDeadlineDays: 10,
        },
        counts: { critical: 1, warning: 1, info: 1 },
        textLength: 0,
      },
    });
  });

  it("retorna null para entrada nula, data inválida ou taxas fora da faixa", () => {
    expect(parseStoredNoticeAudit(null)).toBeNull();
    expect(parseStoredNoticeAudit(undefined)).toBeNull();
    expect(parseStoredNoticeAudit({ auditedAt: "nao-e-data" })).toBeNull();
    expect(
      parseStoredNoticeAudit({
        auditedAt: "2026-10-01T12:00:00.000Z",
        sourceLabel: "edital.pdf",
        result: {
          findings: [],
          extractedFees: {
            commissionRateBps: 15_000,
            adminFeesCents: null,
            debtsCapCents: null,
            dailyStorageCents: null,
            paymentDeadlineHours: null,
            documentDeadlineDays: null,
          },
        },
      }),
    ).toBeNull();
  });
});
