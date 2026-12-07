import { BRL_MONEY_CAPTURE } from "@/domain/money";

import { type FindingAdder, parseMoneyValue, parsePercentToBps } from "./text";
import type { ExtractedNoticeFees, NoticeFindingSeverity } from "./types";

const DEBTS_CAP_RE = new RegExp(
  `(?:debitos?|ipva|multas?|licenciamento)[^;\\n]{0,140}?(?:ate\\s+(?:o\\s+limite\\s+de\\s+)?|limitad[oa]s?\\s+a\\s+)${BRL_MONEY_CAPTURE}`,
  "i",
);
const DEBTS_BUYER_RE =
  /(?:debitos?|ipva|multas?|licenciamento|dpvat)[^;\n]{0,140}?(?:por\s+conta\s+do\s+arrematante|responsabilidade\s+(?:exclusiva\s+)?do\s+arrematante|correr(?:ao|a)\s+por\s+conta\s+do\s+(?:arrematante|comprador)|a\s+cargo\s+do\s+arrematante)/i;
const DEBTS_SELLER_RE =
  /(?:debitos?|ipva|multas?)[^;\n]{0,120}?(?:quitados?\s+pelo\s+(?:comitente|vendedor|detran)|desvinculad[oa]s?|livres?\s+de\s+(?:quaisquer\s+)?(?:onus|debitos)|isent[oa]s?\s+de\s+debitos)/i;

const COMMISSION_RE =
  /comissao[^;\n]{0,60}?(\d{1,2}(?:[.,]\d{1,2})?)\s*%|(\d{1,2}(?:[.,]\d{1,2})?)\s*%\s*(?:\([^)]+\)\s*)?(?:a\s+titulo\s+de\s+|de\s+)?comissao/i;
// Em tabelas escalonadas ("para lotes até R$ 19.999,99: R$ 850,00"), prioriza o valor após ":" ou o não precedido por "ate".
const ADMIN_TIERED_RE = new RegExp(
  `(?:taxa\\s+(?:administrativa|de\\s+logistica|de\\s+patio|de\\s+remocao|de\\s+entrega|operacional)|despesas?\\s+(?:administrativas?|operacionais?|de\\s+organizacao|de\\s+patio|de\\s+logistica))[^;\\n]{0,90}?(?:ate|de)\\s+${BRL_MONEY_CAPTURE}\\s*(?:a\\s+r\\$\\s*[\\d.,]+)?\\s*[:\\-–]\\s*${BRL_MONEY_CAPTURE}`,
  "i",
);
const ADMIN_SIMPLE_RE = new RegExp(
  `(?:taxa\\s+(?:administrativa|de\\s+logistica|de\\s+patio|de\\s+remocao|de\\s+entrega|operacional)|despesas?\\s+(?:administrativas?|operacionais?|de\\s+organizacao|de\\s+patio|de\\s+logistica))[^;\\n]{0,100}?${BRL_MONEY_CAPTURE}`,
  "i",
);
const STORAGE_RE = new RegExp(
  `(?:estadia|diaria|permanencia\\s+no\\s+patio|guarda)[^;\\n]{0,90}?${BRL_MONEY_CAPTURE}`,
  "i",
);

const PAYMENT_DEADLINE_RE =
  /(?:pagamento|quitacao)[^;\n]{0,100}?(?:prazo\s+(?:maximo\s+)?de\s+|em\s+ate\s+|ate\s+)(\d{1,3})\s*(horas?|h\b|dias?\s+uteis?|dias?)/i;
const DOC_DEADLINE_RE =
  /(?:documentacao|documento|atpv-?e|crv|crlv|transferencia|emissao\s+do\s+documento)[^;\n]{0,110}?(?:ate\s+|prazo\s+(?:de\s+|estimado\s+de\s+)?)(\d{1,3})\s*(dias?\s+uteis?|dias?)/i;
const PICKUP_DEADLINE_RE =
  /(?:retirada\s+do\s+(?:veiculo|bem|lote)|prazo\s+de\s+retirada)[^;\n]{0,90}?(\d{1,3})\s*(dias?\s+uteis?|dias?)/i;

type ConditionRule = {
  id: string;
  severity: NoticeFindingSeverity;
  title: string;
  summary: string;
  pattern: RegExp;
};

const CONDITION_RULES: readonly ConditionRule[] = [
  {
    id: "cond_flood",
    severity: "critical",
    title: "Indício de enchente / alagamento",
    summary: "Veículo com histórico de água/enchente tem alto risco elétrico, estrutural e desvalorização forte.",
    pattern: /\b(?:enchente|alagamento|alagado|submerso|inundacao)\b/i,
  },
  {
    id: "cond_salvage",
    severity: "critical",
    title: "Sucata / circulação vedada",
    summary: "Veículo classificado como sucata ou sem direito a documentação — não pode voltar a circular.",
    pattern: /\b(?:sucata|circulacao\s+vedada|baixa\s+definitiva|sem\s+direito\s+a\s+documentacao)\b/i,
  },
  {
    id: "cond_chassis",
    severity: "critical",
    title: "Chassi ou motor remarcado / divergente",
    summary: "Exige regularização, laudo e reduz drasticamente a liquidez e aceitação em seguradoras.",
    pattern:
      /\b(?:chassi\s+remarcado|remarcacao\s+de\s+chassi|motor\s+remarcado|numeracao\s+(?:do\s+)?(?:chassi|motor)\s+(?:suprimida|divergente|ilegivel|oxidada))\b/i,
  },
  {
    id: "cond_judicial",
    severity: "critical",
    title: "Bloqueio judicial / Renajud",
    summary: "Restrição judicial pode atrasar meses a transferência ou impedir licenciamento.",
    pattern: /\b(?:renajud|bloqueio\s+judicial|restricao\s+judicial|penhora\s+judicial)\b/i,
  },
  {
    id: "cond_large_damage",
    severity: "critical",
    title: "Sinistro de grande monta",
    summary: "Grande monta exige atenção redobrada quanto à viabilidade de regularização e revenda.",
    pattern: /\b(?:grande\s+monta)\b/i,
  },
  {
    id: "cond_medium_damage",
    severity: "warning",
    title: "Sinistro de média monta / CSV",
    summary: "Exige laudo CSV/Inmetro para desbloqueio e costuma constar sinistro no documento.",
    pattern:
      /\b(?:media\s+monta|certificado\s+de\s+seguranca\s+veicular|\bcsv\b|sinistrado|recuperado\s+de\s+sinistro)\b/i,
  },
  {
    id: "cond_no_key",
    severity: "warning",
    title: "Veículo sem chave",
    summary: "Previna custo de chaveiro/codificação e impossibilidade de testar ignição no pátio.",
    pattern: /\b(?:sem\s+chave|ausencia\s+de\s+chave|nao\s+possui\s+chave)\b/i,
  },
  {
    id: "cond_untested",
    severity: "info",
    title: "Motor/câmbio não testados ou vendido no estado",
    summary: "Sem garantia de funcionamento mecânico; mantenha reserva de risco adequada.",
    pattern:
      /\b(?:motor\s+(?:e\s+cambio\s+)?nao\s+testad[oa]s?|no\s+estado\s+em\s+que\s+se\s+encontra|sem\s+garantia\s+de\s+funcionamento)\b/i,
  },
];

function formatBRLAmount(amountCents: number): string {
  return (amountCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
}

export function auditDebts(folded: string, extractedFees: ExtractedNoticeFees, addFinding: FindingAdder): void {
  const debtsCapMatch = DEBTS_CAP_RE.exec(folded);
  if (debtsCapMatch) {
    const cap = parseMoneyValue(debtsCapMatch[1] ?? "");
    if (cap !== null) extractedFees.debtsCapCents = cap;
    addFinding(
      "debts_capped",
      "debts",
      "warning",
      "Débitos com teto para o arrematante",
      cap !== null
        ? `O edital atribui débitos ao arrematante até o teto identificado de R$ ${formatBRLAmount(cap)}.`
        : "O edital estabelece teto de responsabilidade por débitos para o arrematante.",
      debtsCapMatch,
    );
  }

  const debtsBuyerMatch = DEBTS_BUYER_RE.exec(folded);
  if (debtsBuyerMatch && !debtsCapMatch) {
    addFinding(
      "debts_buyer",
      "debts",
      "critical",
      "Débitos por conta do arrematante",
      "IPVA, multas ou licenciamento ficam a cargo do arrematante. Consulte o valor exato antes de fixar o lance.",
      debtsBuyerMatch,
    );
  }

  const debtsSellerMatch = DEBTS_SELLER_RE.exec(folded);
  if (debtsSellerMatch && !debtsBuyerMatch) {
    addFinding(
      "debts_seller",
      "debts",
      "info",
      "Débitos quitados ou desvinculados pelo comitente",
      "O edital indica quitação ou desvinculação de débitos anteriores pelo comitente/órgão.",
      debtsSellerMatch,
    );
  }
}

export function auditFees(folded: string, extractedFees: ExtractedNoticeFees, addFinding: FindingAdder): void {
  const commissionMatch = COMMISSION_RE.exec(folded);
  const rate = commissionMatch ? parsePercentToBps(commissionMatch[1] ?? commissionMatch[2] ?? "") : null;
  if (commissionMatch && rate !== null) {
    extractedFees.commissionRateBps = rate;
    addFinding(
      "commission_rate",
      "fees",
      "info",
      `Comissão do leiloeiro: ${(rate / 100).toLocaleString("pt-BR")}%`,
      "Percentual de comissão sobre o lance arrematado identificado no edital.",
      commissionMatch,
    );
  }

  const adminTieredMatch = ADMIN_TIERED_RE.exec(folded);
  const adminFeeMatch = adminTieredMatch ?? ADMIN_SIMPLE_RE.exec(folded);
  if (adminFeeMatch) {
    const captured = adminTieredMatch ? (adminTieredMatch[2] ?? "") : (adminFeeMatch[1] ?? "");
    const fee = parseMoneyValue(captured);
    if (fee !== null) {
      extractedFees.adminFeesCents = fee;
      addFinding(
        "admin_fee",
        "fees",
        "warning",
        `Taxa administrativa / logística: R$ ${formatBRLAmount(fee)}`,
        adminTieredMatch
          ? "Tabela escalonada de taxa administrativa detectada — confira a faixa correspondente ao seu lance."
          : "Taxa fixa adicional cobrada além da comissão do leiloeiro.",
        adminFeeMatch,
      );
    }
  }

  const storageMatch = STORAGE_RE.exec(folded);
  if (storageMatch) {
    const daily = parseMoneyValue(storageMatch[1] ?? "");
    if (daily !== null) extractedFees.dailyStorageCents = daily;
    addFinding(
      "daily_storage",
      "fees",
      "warning",
      daily !== null
        ? `Diária de estadia em pátio: R$ ${formatBRLAmount(daily)}`
        : "Cobrança de estadia em pátio após o prazo",
      "Atraso na retirada gera cobrança diária de permanência no pátio.",
      storageMatch,
    );
  }
}

export function auditDeadlines(folded: string, extractedFees: ExtractedNoticeFees, addFinding: FindingAdder): void {
  const paymentMatch = PAYMENT_DEADLINE_RE.exec(folded);
  if (paymentMatch) {
    const qty = Number(paymentMatch[1]);
    const unit = paymentMatch[2] ?? "";
    if (Number.isFinite(qty) && qty > 0 && qty <= 365) {
      const hours = unit.startsWith("h") ? qty : qty * 24;
      extractedFees.paymentDeadlineHours = hours;
      addFinding(
        "payment_deadline",
        "deadlines",
        hours <= 48 ? "warning" : "info",
        `Prazo de pagamento: ${qty} ${unit.trim()}`,
        hours <= 48
          ? "Prazo curto de quitação — garanta liquidez imediata antes de dar o lance."
          : "Prazo de pagamento identificado no edital.",
        paymentMatch,
      );
    }
  }

  const docMatch = DOC_DEADLINE_RE.exec(folded);
  if (docMatch) {
    const days = Number(docMatch[1]);
    const unit = docMatch[2] ?? "dias";
    if (Number.isFinite(days) && days > 0 && days <= 365) {
      extractedFees.documentDeadlineDays = days;
      addFinding(
        "document_deadline",
        "deadlines",
        days >= 45 ? "warning" : "info",
        `Prazo de documentação / ATPV-e: ${days} ${unit.trim()}`,
        days >= 45
          ? "Prazo longo de entrega de documento — impacta diretamente o tempo de capital parado (giro)."
          : "Prazo estimado para disponibilização da documentação.",
        docMatch,
      );
    }
  }

  const pickupMatch = PICKUP_DEADLINE_RE.exec(folded);
  if (pickupMatch) {
    addFinding(
      "pickup_deadline",
      "deadlines",
      "info",
      `Prazo de retirada: ${pickupMatch[1]} ${(pickupMatch[2] ?? "dias").trim()}`,
      "Confira agendamento e necessidade de guincho dentro do prazo para evitar diárias.",
      pickupMatch,
    );
  }
}

export function auditConditions(folded: string, addFinding: FindingAdder): void {
  for (const rule of CONDITION_RULES) {
    const match = rule.pattern.exec(folded);
    if (match) addFinding(rule.id, "condition", rule.severity, rule.title, rule.summary, match);
  }
}
