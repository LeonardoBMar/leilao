import { z } from "zod";

import type { NoticeFinding } from "@/domain/lots/notice-audit";
import { bps, cents } from "@/domain/money";

import type { StoredNoticeAudit } from "./types";

const storedNoticeFindingSchema = z.object({
  id: z.string(),
  category: z.enum(["debts", "fees", "deadlines", "condition"]),
  severity: z.enum(["critical", "warning", "info"]),
  title: z.string(),
  summary: z.string(),
  excerpt: z.string(),
});

const storedNoticeAuditSchema = z.object({
  auditedAt: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
  sourceLabel: z.string(),
  result: z.object({
    findings: z.array(storedNoticeFindingSchema),
    extractedFees: z.object({
      commissionRateBps: z.number().int().min(0).max(10_000).nullable(),
      adminFeesCents: z.number().int().min(0).max(100_000_000).nullable(),
      debtsCapCents: z.number().int().min(0).max(100_000_000).nullable(),
      dailyStorageCents: z.number().int().min(0).max(100_000_000).nullable(),
      paymentDeadlineHours: z.number().int().min(0).max(8_760).nullable(),
      documentDeadlineDays: z.number().int().min(0).max(3_650).nullable(),
    }),
    textLength: z.number().int().min(0).optional(),
  }),
});

/**
 * Valida e normaliza o JSONB `lots.notice_audit` (D-97), recalculando as contagens de severidade
 * e convertendo valores monetários/percentuais para `Cents` e `Bps`. Retorna `null` se ausente ou inválido.
 */
export function parseStoredNoticeAudit(raw: unknown): StoredNoticeAudit | null {
  const parsed = storedNoticeAuditSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { auditedAt, sourceLabel, result } = parsed.data;
  const findings: NoticeFinding[] = result.findings;
  const fees = result.extractedFees;
  return {
    auditedAt,
    sourceLabel,
    result: {
      findings,
      extractedFees: {
        commissionRateBps: fees.commissionRateBps === null ? null : bps(fees.commissionRateBps),
        adminFeesCents: fees.adminFeesCents === null ? null : cents(fees.adminFeesCents),
        debtsCapCents: fees.debtsCapCents === null ? null : cents(fees.debtsCapCents),
        dailyStorageCents: fees.dailyStorageCents === null ? null : cents(fees.dailyStorageCents),
        paymentDeadlineHours: fees.paymentDeadlineHours,
        documentDeadlineDays: fees.documentDeadlineDays,
      },
      counts: {
        critical: findings.filter((item) => item.severity === "critical").length,
        warning: findings.filter((item) => item.severity === "warning").length,
        info: findings.filter((item) => item.severity === "info").length,
      },
      textLength: result.textLength ?? 0,
    },
  };
}
