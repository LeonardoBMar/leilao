import "server-only";

import { classifyAnalysisTiming } from "@/domain/results/results";
import type { Prisma } from "@/generated/prisma/client";
import { err, ok, type Result } from "@/lib/result";
import { requireUser } from "@/server/auth";
import { db, isUniqueViolation } from "@/server/db";

import { resolveEventAt } from "./event-time";
import type { ResultInput } from "./schemas";

export type RecordResultError = "lot_not_found" | "analysis_not_found" | "stale" | "invalid_date";

/** CHECK do banco: correção sempre tem motivo. O modal não pede; fica registrado que não foi informado. */
const DEFAULT_CORRECTION_REASON = "Corrigido pela ficha do lote (motivo não informado).";

type LatestResultRow = {
  id: string;
  revision: number;
  recordedAt: Date;
  eventAt: Date | null;
  priorDeclared: boolean;
  sourceUrl: string | null;
  sourceNotes: string | null;
  decisionReason: string | null;
  notes: string | null;
};

type LotContext = {
  auction: { startsAt: Date };
  listing: { url: string; endsAt: Date | null } | null;
};

/**
 * Registra o resultado do lote ou uma correção (RF-06). Sempre insere uma nova revisão: a anterior e o motivo
 * são preservados (CA-14). A temporalidade da análise vinculada é calculada aqui (SPEC §10), nunca pelo cliente.
 * Fonte, motivo da decisão e observações repetem os da revisão anterior; sem ela, a fonte é o anúncio ligado.
 */
export async function recordResult(lotId: string, input: ResultInput): Promise<Result<null, RecordResultError>> {
  const user = await requireUser();

  try {
    return await db.$transaction(async (tx) => {
      const lot = await tx.lot.findFirst({
        where: { id: lotId, ownerId: user.id },
        select: { auction: { select: { startsAt: true } }, listing: { select: { url: true, endsAt: true } } },
      });
      if (!lot) return err("lot_not_found");

      const revisions = await tx.result.findMany({
        where: { lotId, ownerId: user.id },
        orderBy: { revision: "desc" },
        select: {
          id: true,
          revision: true,
          recordedAt: true,
          eventAt: true,
          priorDeclared: true,
          sourceUrl: true,
          sourceNotes: true,
          decisionReason: true,
          notes: true,
        },
      });
      const latest = revisions[0];
      const first = revisions.at(-1);
      // O formulário foi aberto sobre outra revisão (ex.: correção salva em outra aba).
      if ((latest?.revision ?? 0) !== input.baseRevision) return err("stale");

      const now = new Date();
      const eventOutcome = resolveResultEventAt(input.eventDate, lot, latest, now);
      if (!eventOutcome.ok) return eventOutcome;
      const eventAt = eventOutcome.value;

      // Declaração antiga ("análise anterior ao desfecho") só vale enquanto o horário segue desconhecido.
      const priorDeclared = Boolean(input.analysisId) && eventAt === null && (latest?.priorDeclared ?? false);
      const timingOutcome = await resolveResultAnalysisTiming(tx, {
        ownerId: user.id,
        lotId,
        analysisId: input.analysisId,
        firstRecordedAt: first?.recordedAt ?? now,
        eventAt,
        priorDeclared,
      });
      if (!timingOutcome.ok) return timingOutcome;

      await tx.result.create({
        data: buildResultCreateData({
          ownerId: user.id,
          lotId,
          lot,
          latest,
          input,
          eventAt,
          analysisTiming: timingOutcome.value,
          priorDeclared,
        }),
      });
      return ok(null);
    });
  } catch (error) {
    // Duas revisões com o mesmo número ao mesmo tempo: a segunda perde (unique lot_id + revision).
    if (isUniqueViolation(error)) return err("stale");
    throw error;
  }
}

function resolveResultEventAt(
  eventDate: ResultInput["eventDate"],
  lot: LotContext,
  latest: LatestResultRow | undefined,
  now: Date,
): Result<Date | null, RecordResultError> {
  if (!eventDate) return ok(null);
  const eventAt = resolveEventAt(
    eventDate,
    [latest?.eventAt ?? null, lot.listing?.endsAt ?? null, lot.auction.startsAt],
    now,
  );
  return eventAt ? ok(eventAt) : err("invalid_date");
}

async function resolveResultAnalysisTiming(
  tx: Prisma.TransactionClient,
  params: {
    ownerId: string;
    lotId: string;
    analysisId: ResultInput["analysisId"];
    firstRecordedAt: Date;
    eventAt: Date | null;
    priorDeclared: boolean;
  },
): Promise<Result<"prior" | "retrospective" | "unknown", RecordResultError>> {
  if (!params.analysisId) return ok("unknown");
  // Composta (analysis_id, lot_id) no banco garante o mesmo lote; aqui também exigimos versão fixada (CA-16).
  const analysis = await tx.analysis.findFirst({
    where: { id: params.analysisId, lotId: params.lotId, ownerId: params.ownerId, status: "fixed" },
    select: { fixedAt: true, knownResultAtCreation: true },
  });
  if (!analysis?.fixedAt) return err("analysis_not_found");
  return ok(
    classifyAnalysisTiming({
      analysisFixedAt: analysis.fixedAt,
      knownResultAtCreation: analysis.knownResultAtCreation,
      firstResultRecordedAt: params.firstRecordedAt,
      eventAt: params.eventAt,
      priorDeclared: params.priorDeclared,
    }),
  );
}

function buildResultCreateData(params: {
  ownerId: string;
  lotId: string;
  lot: LotContext;
  latest: LatestResultRow | undefined;
  input: ResultInput;
  eventAt: Date | null;
  analysisTiming: "prior" | "retrospective" | "unknown";
  priorDeclared: boolean;
}): Prisma.ResultUncheckedCreateInput {
  const { ownerId, lotId, lot, latest, input, eventAt, analysisTiming, priorDeclared } = params;
  const isCorrection = latest !== undefined;
  return {
    ownerId,
    lotId,
    revision: (latest?.revision ?? 0) + 1,
    supersedesResultId: latest?.id ?? null,
    outcome: input.outcome,
    finalBidCents: input.outcome === "sold" ? (input.finalBid ?? null) : null,
    eventAt,
    sourceUrl: latest ? latest.sourceUrl : (lot.listing?.url ?? null),
    sourceNotes: latest?.sourceNotes ?? null,
    personalOutcome: input.personalOutcome,
    decisionReason: latest?.decisionReason ?? null,
    notes: latest?.notes ?? null,
    analysisId: input.analysisId ?? null,
    analysisTiming,
    priorDeclared,
    correctionReason: isCorrection ? (input.correctionReason ?? DEFAULT_CORRECTION_REASON) : null,
  };
}
