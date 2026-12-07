import { auditConditions, auditDeadlines, auditDebts, auditFees } from "./notice-audit/rules";
import { createFindingAdder, prepareText } from "./notice-audit/text";
import {
  type ExtractedNoticeFees,
  type NoticeAuditResult,
  type NoticeFinding,
  type NoticeFindingCategory,
  type NoticeFindingSeverity,
  SEVERITY_ORDER,
} from "./notice-audit/types";

export type { ExtractedNoticeFees, NoticeAuditResult, NoticeFinding, NoticeFindingCategory, NoticeFindingSeverity };

/**
 * Auditoria determinística de edital (D-97): identifica cláusulas críticas de débitos, taxas extras,
 * prazos e alertas de condição em editais brasileiros de leilão de veículos (Detran, Superbid, Freitas,
 * Copart, Sodré, Leilo), sempre citando o trecho literal encontrado no texto.
 */
export function auditNoticeText(rawText: string): NoticeAuditResult {
  const prepared = prepareText(rawText);
  const { clean, folded } = prepared;
  const extractedFees: ExtractedNoticeFees = {
    commissionRateBps: null,
    adminFeesCents: null,
    debtsCapCents: null,
    dailyStorageCents: null,
    paymentDeadlineHours: null,
    documentDeadlineDays: null,
  };

  if (clean.length === 0) {
    return {
      findings: [],
      extractedFees,
      counts: { critical: 0, warning: 0, info: 0 },
      textLength: 0,
    };
  }

  const findings = new Map<string, NoticeFinding>();
  const addFinding = createFindingAdder(prepared, findings);

  auditDebts(folded, extractedFees, addFinding);
  auditFees(folded, extractedFees, addFinding);
  auditDeadlines(folded, extractedFees, addFinding);
  auditConditions(folded, addFinding);

  const sorted = [...findings.values()].toSorted((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  return {
    findings: sorted,
    extractedFees,
    counts: {
      critical: sorted.filter((item) => item.severity === "critical").length,
      warning: sorted.filter((item) => item.severity === "warning").length,
      info: sorted.filter((item) => item.severity === "info").length,
    },
    textLength: clean.length,
  };
}
