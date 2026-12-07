import type { Bps, Cents } from "@/domain/money";

export type NoticeFindingSeverity = "critical" | "warning" | "info";
export type NoticeFindingCategory = "debts" | "fees" | "deadlines" | "condition";

export type NoticeFinding = {
  id: string;
  category: NoticeFindingCategory;
  severity: NoticeFindingSeverity;
  title: string;
  summary: string;
  excerpt: string;
};

export type ExtractedNoticeFees = {
  commissionRateBps: Bps | null;
  adminFeesCents: Cents | null;
  debtsCapCents: Cents | null;
  dailyStorageCents: Cents | null;
  paymentDeadlineHours: number | null;
  documentDeadlineDays: number | null;
};

export type NoticeAuditResult = {
  findings: NoticeFinding[];
  extractedFees: ExtractedNoticeFees;
  counts: { critical: number; warning: number; info: number };
  textLength: number;
};

export const SEVERITY_ORDER: Record<NoticeFindingSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};
