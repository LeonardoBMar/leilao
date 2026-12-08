import "server-only";

import { cache } from "react";
import { z } from "zod";

import { type AnalysisInputs, calculateMaxBid } from "@/domain/finance/calculator";
import type { AnalysisDiffSnapshot } from "@/domain/finance/diff";
import { parseDiligenceChecklist, summarizeDiligence } from "@/domain/lots/diligence";
import { bps, cents } from "@/domain/money";
import { getLotMarketBands } from "@/features/research/queries";
import type { Prisma } from "@/generated/prisma/client";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";
import { findRelistHistory, relistListingSelect } from "@/server/market/relist-history";

import { listingFipeOf } from "./draft-defaults";
import { readMarketSnapshot } from "./market-snapshot";
import type { AnalysisDetail, AnalysisVersion, CalibrationItem } from "./types";

const money = (value: number | null) => (value === null ? null : cents(value));

export const analysisColumns = {
  marketValueCents: true,
  repairCostCents: true,
  documentationCostCents: true,
  transportCostCents: true,
  tiresCostCents: true,
  serviceCostCents: true,
  otherFeesCents: true,
  debtsCostCents: true,
  sellingCostCents: true,
  taxCostCents: true,
  commissionMode: true,
  commissionFixedCents: true,
  commissionRateBps: true,
  riskReserveCents: true,
  desiredMarginCents: true,
  riskReserveBps: true,
  desiredMarginBps: true,
} satisfies Prisma.AnalysisSelect;

type InputRow = Prisma.AnalysisGetPayload<{ select: typeof analysisColumns }>;

/** Colunas do banco → entradas do domínio. */
export function toInputs(row: InputRow): AnalysisInputs {
  return {
    marketValue: money(row.marketValueCents),
    repairCost: money(row.repairCostCents),
    documentationCost: money(row.documentationCostCents),
    transportCost: money(row.transportCostCents),
    tiresCost: money(row.tiresCostCents),
    serviceCost: money(row.serviceCostCents),
    otherFees: money(row.otherFeesCents),
    debtsCost: money(row.debtsCostCents),
    sellingCost: money(row.sellingCostCents),
    taxCost: money(row.taxCostCents),
    commissionMode: row.commissionMode,
    commissionFixed: money(row.commissionFixedCents),
    commissionRateBps: row.commissionRateBps === null ? null : bps(row.commissionRateBps),
    riskReserve: money(row.riskReserveCents),
    riskReserveRateBps: row.riskReserveBps === null ? null : bps(row.riskReserveBps),
    desiredMargin: money(row.desiredMarginCents),
    desiredMarginRateBps: row.desiredMarginBps === null ? null : bps(row.desiredMarginBps),
  };
}

const analysisDetailSelect = {
  id: true,
  version: true,
  status: true,
  ...analysisColumns,
  marketReferenceDate: true,
  marketReferenceSource: true,
  fipeValueCents: true,
  fipeReferenceMonth: true,
  fipeReferenceSource: true,
  expectedHoldDays: true,
  notes: true,
  knownResultAtCreation: true,
  isViable: true,
  maxBidCents: true,
  totalAtMaxBidCents: true,
  marginAtMaxBidCents: true,
  formulaVersion: true,
  fixedAt: true,
  marketSnapshot: true,
  createdAt: true,
  updatedAt: true,
  lot: {
    select: {
      id: true,
      lotNumber: true,
      brand: true,
      model: true,
      vehicleVersion: true,
      modelYear: true,
      mileageKm: true,
      lotUrl: true,
      currentBidCents: true,
      diligenceChecklist: true,
      auction: { select: { id: true, name: true, city: true, state: true } },
      analyses: { where: { status: "draft" }, select: { id: true } },
      _count: { select: { results: true } },
      listing: {
        select: {
          ...relistListingSelect,
          category: true,
          hasKey: true,
          recoveryType: true,
          conditionFlags: true,
          inspectionResult: true,
          inspectionNotes: true,
          photoUrls: true,
          marketValueCents: true,
          marketValueOrigin: true,
          marketValueRefMonth: true,
          source: { select: { name: true } },
        },
      },
    },
  },
} satisfies Prisma.AnalysisSelect;

type AnalysisDetailRow = Prisma.AnalysisGetPayload<{ select: typeof analysisDetailSelect }>;

/** `null` para inexistente ou de outro dono; quem renderiza decide `notFound()`. */
export async function getAnalysis(id: string): Promise<AnalysisDetail | null> {
  const user = await requireUser();
  const row = await db.analysis.findFirst({
    where: { id, ownerId: user.id },
    select: analysisDetailSelect,
  });
  if (!row) return null;

  const { lot } = row;
  const relist = await findRelistHistory(lot.listing);
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    inputs: toInputs(row),
    references: buildAnalysisReferences(row),
    outputs: buildAnalysisOutputs(row),
    fixedAt: row.fixedAt,
    marketSnapshot: readMarketSnapshot(row.marketSnapshot),
    createdAt: row.createdAt,
    vehicle: buildAnalysisVehicle(lot.listing),
    updatedAt: row.updatedAt,
    lot: buildAnalysisLot(lot, relist),
    listingFipe: lot.listing === null ? null : listingFipeOf(lot.listing),
    openDraftId: lot.analyses[0]?.id ?? null,
  };
}

function buildAnalysisReferences(row: AnalysisDetailRow): AnalysisDetail["references"] {
  return {
    marketReferenceDate: row.marketReferenceDate,
    marketReferenceSource: row.marketReferenceSource,
    fipeValue: money(row.fipeValueCents),
    fipeReferenceMonth: row.fipeReferenceMonth,
    fipeReferenceSource: row.fipeReferenceSource,
    expectedHoldDays: row.expectedHoldDays,
    notes: row.notes,
    knownResultAtCreation: row.knownResultAtCreation,
  };
}

function buildAnalysisOutputs(row: AnalysisDetailRow): AnalysisDetail["outputs"] {
  if (row.status !== "fixed" || row.isViable === null || row.formulaVersion === null) return null;
  return {
    isViable: row.isViable,
    maxBid: money(row.maxBidCents),
    totalAtMaxBid: money(row.totalAtMaxBidCents),
    marginAtMaxBid: money(row.marginAtMaxBidCents),
    formulaVersion: row.formulaVersion,
  };
}

function buildAnalysisVehicle(listing: AnalysisDetailRow["lot"]["listing"]): AnalysisDetail["vehicle"] {
  // Sem anúncio ligado, o botão "Estimar a partir da FIPE" supõe carro sem sinistro declarado.
  return {
    isMotorcycle: listing?.category === "Motos",
    damageLevel: listing?.damageLevel ?? null,
    airbagDeployed: listing?.conditionFlags.includes("airbag_deployed") ?? false,
    missingParts: listing?.conditionFlags.includes("missing_parts") ?? false,
  };
}

function buildAnalysisLot(
  lot: AnalysisDetailRow["lot"],
  relist: AnalysisDetail["lot"]["context"]["relist"],
): AnalysisDetail["lot"] {
  return {
    id: lot.id,
    lotNumber: lot.lotNumber,
    title: `${lot.brand} ${lot.model} ${lot.modelYear}`,
    currentBid: money(lot.currentBidCents),
    hasResult: lot._count.results > 0,
    diligence: summarizeDiligence(parseDiligenceChecklist(lot.diligenceChecklist)),
    auction: { id: lot.auction.id, name: lot.auction.name },
    context: buildAnalysisLotContext(lot, lot.listing, relist),
  };
}

function buildAnalysisLotContext(
  lot: AnalysisDetailRow["lot"],
  listing: AnalysisDetailRow["lot"]["listing"],
  relist: AnalysisDetail["lot"]["context"]["relist"],
): AnalysisDetail["lot"]["context"] {
  const base = { vehicleVersion: lot.vehicleVersion, mileageKm: lot.mileageKm, relist };
  if (listing === null) {
    return {
      ...base,
      lotUrl: lot.lotUrl,
      sourceName: null,
      city: lot.auction.city,
      state: lot.auction.state,
      endsAt: null,
      fuel: null,
      hasKey: null,
      recoveryType: null,
      damageLevel: null,
      conditionFlags: [],
      inspection: null,
      inspectionNotes: null,
      listingPhotoUrls: [],
    };
  }
  return {
    ...base,
    lotUrl: lot.lotUrl ?? listing.url,
    sourceName: listing.source.name,
    city: listing.city ?? lot.auction.city,
    state: listing.state ?? lot.auction.state,
    endsAt: listing.endsAt,
    fuel: listing.fuel,
    hasKey: listing.hasKey,
    recoveryType: listing.recoveryType,
    damageLevel: listing.damageLevel,
    conditionFlags: listing.conditionFlags,
    inspection: listing.inspectionResult,
    inspectionNotes: listing.inspectionNotes,
    listingPhotoUrls: listing.photoUrls,
  };
}

/**
 * Todas as versões de um lote, da mais recente para a mais antiga (RF-05). Memo por requisição (D-44): na ficha do lote,
 * o painel de análises e o próximo passo leem a mesma lista.
 */
export const listLotAnalyses = cache(async (lotId: string): Promise<AnalysisVersion[]> => {
  const user = await requireUser();
  const rows = await db.analysis.findMany({
    where: { lotId, ownerId: user.id },
    orderBy: { version: "desc" },
    select: {
      id: true,
      version: true,
      status: true,
      isViable: true,
      maxBidCents: true,
      knownResultAtCreation: true,
      fixedAt: true,
      updatedAt: true,
    },
  });
  return rows.map(({ maxBidCents, ...row }) => ({ ...row, maxBid: money(maxBidCents) }));
});

/**
 * Carrega outra versão do mesmo lote para comparação (diff, D-88).
 * Filtra por `ownerId` e `lotId` para nunca comparar análises de lotes ou donos diferentes.
 */
export async function getAnalysisForComparison(
  lotId: string,
  analysisId: string,
): Promise<AnalysisDiffSnapshot | null> {
  const user = await requireUser();
  const row = await db.analysis.findFirst({
    where: { id: analysisId, lotId, ownerId: user.id },
    select: {
      id: true,
      version: true,
      status: true,
      formulaVersion: true,
      ...analysisColumns,
      fipeValueCents: true,
      expectedHoldDays: true,
      maxBidCents: true,
      isViable: true,
      notes: true,
    },
  });
  if (!row) return null;
  const inputs = toInputs(row);
  // Para rascunhos, deriva limite e viabilidade em memória para o diff mostrar o impacto antes de fixar.
  const draftOutcome = row.status === "draft" ? calculateMaxBid(inputs) : null;
  const maxBid =
    row.status === "fixed" ? money(row.maxBidCents) : draftOutcome?.kind === "viable" ? draftOutcome.maxBid : null;
  const isViable =
    row.status === "fixed"
      ? row.isViable
      : draftOutcome === null || draftOutcome.kind === "incomplete"
        ? null
        : draftOutcome.kind === "viable";
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    formulaVersion: row.formulaVersion,
    inputs,
    fipeValue: money(row.fipeValueCents),
    expectedHoldDays: row.expectedHoldDays,
    maxBid,
    isViable,
    notes: row.notes,
  };
}

/**
 * Calibração (docs/PLANO-MERCADO.md §7): a revisão vigente de cada lote do usuário, quando o lote foi arrematado com
 * preço conhecido e a análise vinculada foi fixada antes do desfecho (`prior`, SPEC §10). A faixa da época vem do
 * snapshot da fixação (D-74) ou, nas fixadas antes dele, do recálculo só com as vendas encerradas antes da fixação: a
 * Calibração nunca olha vendas posteriores. Lotes arquivados entram: são histórico.
 */
const idRowsSchema = z.array(z.object({ id: z.uuid() }));

export async function getCalibration(): Promise<CalibrationItem[]> {
  const user = await requireUser();
  const eligibleRows = idRowsSchema.parse(
    await db.$queryRaw`
      SELECT id FROM (
        SELECT DISTINCT ON (lot_id) id, outcome, final_bid_cents, analysis_timing, analysis_id
        FROM results
        WHERE owner_id = ${user.id}::uuid
        ORDER BY lot_id ASC, revision DESC
      ) current_results
      WHERE outcome = 'sold'
        AND final_bid_cents IS NOT NULL
        AND analysis_timing = 'prior'
        AND analysis_id IS NOT NULL
    `,
  );
  if (eligibleRows.length === 0) return [];

  const current = await db.result.findMany({
    where: { ownerId: user.id, id: { in: eligibleRows.map((row) => row.id) } },
    orderBy: { lotId: "asc" },
    select: {
      lotId: true,
      outcome: true,
      finalBidCents: true,
      analysisTiming: true,
      lot: {
        select: { lotNumber: true, brand: true, model: true, modelYear: true, listing: { select: { category: true } } },
      },
      analysis: {
        select: { id: true, status: true, fixedAt: true, isViable: true, maxBidCents: true, marketSnapshot: true },
      },
    },
  });
  const eligible = current.flatMap((result) => {
    const { analysis, lot } = result;
    if (result.outcome !== "sold" || result.finalBidCents === null || result.analysisTiming !== "prior") return [];
    if (analysis === null || analysis.status !== "fixed" || analysis.fixedAt === null) return [];
    const fixedAt = analysis.fixedAt;
    return [
      {
        result,
        analysis,
        lot,
        fixedAt,
        finalBid: cents(result.finalBidCents),
        snapshot: readMarketSnapshot(analysis.marketSnapshot),
      },
    ];
  });
  // Fixadas antes do snapshot (D-74): a faixa da época é recalculada, todas de uma vez (D-79).
  const recomputed = await getLotMarketBands(
    eligible.flatMap((item) => (item.snapshot === null ? [{ lotId: item.result.lotId, until: item.fixedAt }] : [])),
  );
  return eligible
    .map(({ result, analysis, lot, fixedAt, finalBid, snapshot }): CalibrationItem => {
      const band = snapshot === null ? (recomputed.get(result.lotId) ?? null) : snapshot.band;
      return {
        lotId: result.lotId,
        analysisId: analysis.id,
        label: `Lote ${lot.lotNumber} · ${lot.brand} ${lot.model} ${lot.modelYear}`,
        category: lot.listing?.category ?? null,
        fixedAt,
        limit: analysis.isViable && analysis.maxBidCents !== null ? cents(analysis.maxBidCents) : null,
        finalBid,
        band: band === null ? null : { low: band.low, median: band.median, high: band.high },
        bandSource: snapshot === null ? "recomputed" : "snapshot",
      };
    })
    .toSorted((a, b) => b.fixedAt.getTime() - a.fixedAt.getTime());
}
