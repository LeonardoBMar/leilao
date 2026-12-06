import "server-only";

import { cache } from "react";
import { z } from "zod";

import { compareToFixedLimit, roomToFixedLimit } from "@/domain/finance/calculator";
import { estimatePrice, limitFit, type PriceEstimate } from "@/domain/listings/estimates";
import { lotBidSteps } from "@/domain/lots/bid-history";
import { MAX_COMPARE_LOTS } from "@/domain/lots/compare";
import { parseDiligenceChecklist } from "@/domain/lots/diligence";
import type { NoticeFinding } from "@/domain/lots/notice-audit";
import { bps, cents } from "@/domain/money";
import { getEstimateContext } from "@/features/listings/queries";
import type { Prisma } from "@/generated/prisma/client";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";
import { findRelistHistory, relistListingSelect } from "@/server/market/relist-history";
import { getRecentEstimateIndex } from "@/server/market/sold-sales";

import { toFixedLimit } from "./limit";
import { LOT_GROUPS_PAGE_SIZE, LOT_POSITION_COMPARISONS, type LotFilters, LOTS_PAGE_SIZE } from "./schemas";
import type {
  ComparableLotItem,
  FollowedLotBase,
  FollowedLotsOverview,
  LotDetail,
  LotGroupPage,
  LotListItem,
  LotPage,
  StoredNoticeAudit,
} from "./types";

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

function parseStoredNoticeAudit(raw: unknown): StoredNoticeAudit | null {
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

const listSelect = {
  id: true,
  lotNumber: true,
  brand: true,
  model: true,
  vehicleVersion: true,
  modelYear: true,
  isFollowed: true,
  currentBidCents: true,
  currentBidObservedAt: true,
  archivedAt: true,
  auction: { select: { id: true, name: true, startsAt: true, archivedAt: true } },
  // No máximo 1 rascunho por lote, sempre na maior versão (RF-05); as 2 mais recentes cobrem rascunho + última fixada.
  analyses: {
    orderBy: { version: "desc" },
    take: 2,
    select: { id: true, status: true, isViable: true, maxBidCents: true, version: true, fixedAt: true },
  },
  _count: { select: { results: true } },
} satisfies Prisma.LotSelect;

type ListRow = Prisma.LotGetPayload<{ select: typeof listSelect }>;

function toListItem(row: ListRow): LotListItem {
  const latestFixed = row.analyses.find((analysis) => analysis.status === "fixed");
  const openDraft = row.analyses.find((analysis) => analysis.status === "draft");
  return {
    id: row.id,
    lotNumber: row.lotNumber,
    brand: row.brand,
    model: row.model,
    vehicleVersion: row.vehicleVersion,
    modelYear: row.modelYear,
    isFollowed: row.isFollowed,
    currentBid: row.currentBidCents === null ? null : cents(row.currentBidCents),
    currentBidObservedAt: row.currentBidObservedAt,
    archivedAt: row.archivedAt,
    auction: row.auction,
    limit:
      latestFixed?.isViable != null && latestFixed.fixedAt
        ? {
            isViable: latestFixed.isViable,
            maxBid: latestFixed.maxBidCents === null ? null : cents(latestFixed.maxBidCents),
            version: latestFixed.version,
            fixedAt: latestFixed.fixedAt,
          }
        : null,
    openDraftId: openDraft?.id ?? null,
    hasResult: row._count.results > 0,
  };
}

/**
 * Lotes do usuário que atendem aos filtros. Com `auctionId`, os daquele leilão (inclusive de leilão arquivado, para
 * consulta). Sem `auctionId`, a visão global: ativos = lote e leilão não arquivados (RF-08).
 */
function lotWhere(ownerId: string, filters: LotFilters, auctionId?: string, now = new Date()): Prisma.LotWhereInput {
  const archivedScope: Prisma.LotWhereInput = auctionId
    ? { auctionId, archivedAt: filters.archived ? { not: null } : null }
    : filters.archived
      ? { OR: [{ archivedAt: { not: null } }, { auction: { archivedAt: { not: null } } }] }
      : { archivedAt: null, auction: { archivedAt: null } };

  return {
    AND: [
      { ownerId },
      archivedScope,
      filters.followedOnly ? { isFollowed: true } : {},
      filters.analysis === "com" ? { analyses: { some: { status: "fixed" } } } : {},
      filters.analysis === "sem" ? { analyses: { none: { status: "fixed" } } } : {},
      filters.analysis === "rascunho" ? { analyses: { some: { status: "draft" } } } : {},
      filters.result === "com" ? { results: { some: {} } } : {},
      filters.result === "sem" ? { results: { none: {} } } : {},
      filters.timing === "proximos" ? { auction: { startsAt: { gte: now } } } : {},
      filters.timing === "realizados" ? { auction: { startsAt: { lt: now } } } : {},
      filters.search
        ? {
            OR: [
              { lotNumber: { contains: filters.search, mode: "insensitive" } },
              { brand: { contains: filters.search, mode: "insensitive" } },
              { model: { contains: filters.search, mode: "insensitive" } },
            ],
          }
        : {},
    ],
  };
}

const positionProjectionSelect = {
  id: true,
  currentBidCents: true,
  analyses: {
    where: { status: "fixed" },
    orderBy: { version: "desc" },
    take: 1,
    select: { isViable: true, maxBidCents: true, version: true, fixedAt: true },
  },
} satisfies Prisma.LotSelect;

type PositionProjectionRow = Prisma.LotGetPayload<{ select: typeof positionProjectionSelect }>;

function limitOfProjection(row: PositionProjectionRow) {
  const latestFixed = row.analyses[0];
  return latestFixed?.isViable != null && latestFixed.fixedAt
    ? toFixedLimit({
        isViable: latestFixed.isViable,
        maxBid: latestFixed.maxBidCents === null ? null : cents(latestFixed.maxBidCents),
        version: latestFixed.version,
        fixedAt: latestFixed.fixedAt,
      })
    : null;
}

/** Lance × limite do lote: a mesma comparação da tela (`compareToFixedLimit`). */
function positionOfProjection(row: PositionProjectionRow) {
  return compareToFixedLimit(limitOfProjection(row), row.currentBidCents === null ? null : cents(row.currentBidCents));
}

/** Maior folga primeiro; sem folga calculável (sem limite viável ou sem lance) por último. */
function byRoomProjection(a: PositionProjectionRow, b: PositionProjectionRow): number {
  const roomA = roomToFixedLimit(limitOfProjection(a), a.currentBidCents === null ? null : cents(a.currentBidCents));
  const roomB = roomToFixedLimit(limitOfProjection(b), b.currentBidCents === null ? null : cents(b.currentBidCents));
  if (roomA === null || roomB === null) return roomA === roomB ? 0 : roomA === null ? 1 : -1;
  return roomB - roomA;
}

/**
 * Ids dos lotes na posição pedida (lance × limite). Usado em `listLotsByAuction`, que pagina por leilão no banco.
 * Projeta apenas `id`, `currentBidCents` e última análise fixada para evitar over-fetching de relações completas.
 */
async function positionWhere(ownerId: string, filters: LotFilters): Promise<Prisma.LotWhereInput> {
  if (!filters.position) return {};
  const rows = await db.lot.findMany({ where: lotWhere(ownerId, filters), select: positionProjectionSelect });
  const wanted = LOT_POSITION_COMPARISONS[filters.position];
  return {
    id: {
      in: rows.filter((row) => positionOfProjection(row) === wanted).map((row) => row.id),
    },
  };
}

/** Lista paginada de lotes (ver `lotWhere`). */
export async function listLots(filters: LotFilters, scope: { auctionId?: string } = {}): Promise<LotPage> {
  const user = await requireUser();
  const where = lotWhere(user.id, filters, scope.auctionId);
  const start = (filters.page - 1) * LOTS_PAGE_SIZE;
  const orderBy: Prisma.LotOrderByWithRelationInput[] =
    filters.sort === "folga"
      ? [{ id: "asc" }]
      : filters.sort === "atualizados"
        ? [{ updatedAt: "desc" }, { id: "asc" }]
        : scope.auctionId
          ? [{ lotNumber: "asc" }, { id: "asc" }]
          : [
              { auction: { startsAt: filters.timing === "proximos" ? "asc" : "desc" } },
              { lotNumber: "asc" },
              { id: "asc" },
            ];

  // Posição e folga dependem da análise fixada mais recente: projeta só lance+limite e hidrata apenas a página atual.
  if (filters.position || filters.sort === "folga") {
    let projected = await db.lot.findMany({ where, orderBy, select: positionProjectionSelect });
    if (filters.position) {
      const wanted = LOT_POSITION_COMPARISONS[filters.position];
      projected = projected.filter((row) => positionOfProjection(row) === wanted);
    }
    if (filters.sort === "folga") projected = projected.toSorted(byRoomProjection);
    const total = projected.length;
    const pageIds = projected.slice(start, start + LOTS_PAGE_SIZE).map((row) => row.id);
    if (pageIds.length === 0) {
      return { items: [], total, page: filters.page, pageSize: LOTS_PAGE_SIZE };
    }
    const hydrated = await db.lot.findMany({
      where: { ownerId: user.id, id: { in: pageIds } },
      select: listSelect,
    });
    const byId = new Map(hydrated.map((row) => [row.id, toListItem(row)]));
    const items = pageIds.flatMap((id) => {
      const item = byId.get(id);
      return item ? [item] : [];
    });
    return { items, total, page: filters.page, pageSize: LOTS_PAGE_SIZE };
  }

  const [rows, total] = await Promise.all([
    db.lot.findMany({ where, orderBy, skip: start, take: LOTS_PAGE_SIZE, select: listSelect }),
    db.lot.count({ where }),
  ]);

  return { items: rows.map(toListItem), total, page: filters.page, pageSize: LOTS_PAGE_SIZE };
}

/**
 * Base compartilhada de lotes acompanhados ativos sem resultado (memo por requisição, D-85):
 * usada diretamente pela sidebar (`FollowedLotsNav`, sem carregar estimativas) e enriquecida por
 * `getFollowedLotsOverview` no dashboard, evitando duas consultas paralelas na mesma requisição.
 */
export const getFollowedLotsBase = cache(async (): Promise<FollowedLotBase[]> => {
  const user = await requireUser();
  const rows = await db.lot.findMany({
    where: {
      ownerId: user.id,
      archivedAt: null,
      auction: { archivedAt: null },
      isFollowed: true,
      results: { none: {} },
    },
    orderBy: [{ auction: { startsAt: "asc" } }, { lotNumber: "asc" }, { id: "asc" }],
    select: {
      ...listSelect,
      lotUrl: true,
      listing: {
        select: {
          status: true,
          url: true,
          endsAt: true,
          mileageKm: true,
          category: true,
          damageLevel: true,
          fipeCode: true,
          marketValueFipeCode: true,
          vehicleOrigin: true,
          marketValueCents: true,
        },
      },
    },
  });

  return rows.map(({ listing, lotUrl, ...row }) => ({
    ...toListItem(row),
    lotUrl,
    listing: listing
      ? {
          isOpen: listing.status === "open",
          url: listing.url,
          endsAt: listing.endsAt,
          mileageKm: listing.mileageKm,
          category: listing.category,
          damageLevel: listing.damageLevel,
          fipeCode: listing.fipeCode ?? listing.marketValueFipeCode,
          origin: listing.vehicleOrigin,
          marketValue: listing.marketValueCents === null ? null : cents(listing.marketValueCents),
        }
      : null,
  }));
});

/**
 * Acompanhados do dashboard (D-44): ativos, marcados e sem resultado, do que encerra primeiro (sem anúncio ou sem
 * data, por último, pela data do leilão). Cada um com o provável do anúncio aberto ligado frente ao limite fixado.
 * Memo por requisição: o cabeçalho conta os que têm o provável acima do limite.
 */
export const getFollowedLotsOverview = cache(async (): Promise<FollowedLotsOverview> => {
  await requireUser();
  const [rows, context] = await Promise.all([getFollowedLotsBase(), getEstimateContext()]);

  const items = rows.map(({ listing, ...item }) => {
    const open = listing?.isOpen && (listing.endsAt === null || listing.endsAt > context.now);
    const price =
      listing && open
        ? estimatePrice(
            {
              brand: item.brand,
              model: item.model,
              modelYear: item.modelYear,
              mileageKm: listing.mileageKm,
              category: listing.category,
              damageLevel: listing.damageLevel,
              fipeCode: listing.fipeCode,
              origin: listing.origin,
              marketValue: listing.marketValue,
            },
            context.index,
          )
        : null;
    const maxBid = item.limit?.isViable ? item.limit.maxBid : null;
    return {
      ...item,
      endsAt: listing?.endsAt ?? null,
      price,
      fit: price === null ? null : limitFit(price, maxBid),
    };
  });
  // Estável: sem data de fim, mantém a ordem do banco (data do leilão).
  items.sort((a, b) => {
    if (a.endsAt === null || b.endsAt === null) return a.endsAt === b.endsAt ? 0 : a.endsAt === null ? 1 : -1;
    return a.endsAt.getTime() - b.endsAt.getTime();
  });

  return { items, aboveLimit: items.filter((item) => item.fit === "above").length, now: context.now };
});

/**
 * "Minhas análises" por leilão (D-42): os leilões do usuário, do mais recente, cada um com os lotes que atendem aos
 * filtros. Sem filtro de lote, aparecem também os leilões ainda sem lote. Paginada por leilão.
 */
export async function listLotsByAuction(filters: LotFilters): Promise<LotGroupPage> {
  const user = await requireUser();
  const lots: Prisma.LotWhereInput = { AND: [lotWhere(user.id, filters), await positionWhere(user.id, filters)] };
  const hasLotFilters = Boolean(
    filters.search || filters.followedOnly || filters.analysis || filters.result || filters.position || filters.timing,
  );
  const where: Prisma.AuctionWhereInput = {
    AND: [
      { ownerId: user.id },
      filters.archived
        ? { OR: [{ archivedAt: { not: null } }, { lots: { some: { archivedAt: { not: null } } } }] }
        : { archivedAt: null },
      hasLotFilters ? { lots: { some: lots } } : {},
    ],
  };

  const [rows, total] = await Promise.all([
    db.auction.findMany({
      where,
      // Próximos: o mais perto primeiro. Senão, o mais recente.
      orderBy: [{ startsAt: filters.timing === "proximos" ? "asc" : "desc" }, { id: "asc" }],
      skip: (filters.page - 1) * LOT_GROUPS_PAGE_SIZE,
      take: LOT_GROUPS_PAGE_SIZE,
      select: {
        id: true,
        name: true,
        auctioneer: true,
        startsAt: true,
        archivedAt: true,
        sourceId: true,
        externalId: true,
        lots: { where: lots, orderBy: [{ lotNumber: "asc" }, { id: "asc" }], select: listSelect },
      },
    }),
    db.auction.count({ where }),
  ]);

  // Total de lotes no catálogo dos leilões vindos de uma fonte ("214 no catálogo").
  const keys = rows.flatMap(({ sourceId, externalId }) =>
    sourceId !== null && externalId !== null ? [{ sourceId, auctionExternalId: externalId }] : [],
  );
  const catalog =
    keys.length === 0
      ? []
      : await db.listing.groupBy({
          by: ["sourceId", "auctionExternalId"],
          where: { OR: keys },
          _count: { _all: true },
        });
  const catalogTotal = (sourceId: string, externalId: string) =>
    catalog.find((group) => group.sourceId === sourceId && group.auctionExternalId === externalId)?._count._all ?? 0;

  return {
    groups: rows.map(({ lots: lotRows, sourceId, externalId, ...auction }) => ({
      auction: {
        ...auction,
        catalog:
          sourceId !== null && externalId !== null
            ? { sourceId, externalId, total: catalogTotal(sourceId, externalId) }
            : null,
      },
      lots: lotRows.map(toListItem),
    })),
    total,
    page: filters.page,
    pageSize: LOT_GROUPS_PAGE_SIZE,
  };
}

/** Confirma posse do lote sem carregar detalhes (evita I/O ou parsing pesado em ações públicas). */
export async function hasOwnedLot(id: string): Promise<boolean> {
  const user = await requireUser();
  const row = await db.lot.findFirst({
    where: { id, ownerId: user.id },
    select: { id: true },
  });
  return row !== null;
}

/** `null` para inexistente ou de outro dono; quem renderiza decide `notFound()`. */
export async function getLot(id: string): Promise<LotDetail | null> {
  const user = await requireUser();
  const row = await db.lot.findFirst({
    where: { id, ownerId: user.id },
    select: {
      ...listSelect,
      manufactureYear: true,
      mileageKm: true,
      startingBidCents: true,
      lotUrl: true,
      notes: true,
      updatedAt: true,
      diligenceChecklist: true,
      noticeAudit: true,
      postAuction: { select: { privatePlate: true } },
      listing: {
        select: {
          ...relistListingSelect,
          lastCheckedAt: true,
          source: { select: { name: true } },
          category: true,
          vehicleOrigin: true,
          marketValueCents: true,
          marketValueOrigin: true,
          marketValueRefMonth: true,
          observations: {
            where: { bidCents: { gt: 0 } },
            orderBy: { observedAt: "asc" },
            select: { observedAt: true, bidCents: true },
          },
        },
      },
      _count: { select: { results: true, analyses: { where: { status: "fixed" } } } },
    },
  });
  if (!row) return null;

  const item = toListItem(row);
  const { listing } = row;
  const marketValue = listing?.marketValueCents == null ? null : cents(listing.marketValueCents);
  const now = new Date();
  const needsPriceEstimate = listing?.status === "open" && (listing.endsAt === null || listing.endsAt > now);
  const [estimateIndex, relist] = await Promise.all([
    needsPriceEstimate ? getRecentEstimateIndex() : Promise.resolve(null),
    findRelistHistory(listing, now),
  ]);
  const price: PriceEstimate | null =
    listing && estimateIndex
      ? estimatePrice(
          {
            brand: item.brand,
            model: item.model,
            modelYear: item.modelYear,
            mileageKm: row.mileageKm ?? listing.mileageKm,
            category: listing.category,
            damageLevel: listing.damageLevel,
            fipeCode: listing.fipeCode ?? listing.marketValueFipeCode,
            origin: listing.vehicleOrigin,
            marketValue,
          },
          estimateIndex,
        )
      : null;
  const maxBid = item.limit?.isViable ? item.limit.maxBid : null;

  return {
    ...item,
    manufactureYear: row.manufactureYear,
    mileageKm: row.mileageKm,
    startingBid: row.startingBidCents === null ? null : cents(row.startingBidCents),
    lotUrl: row.lotUrl,
    notes: row.notes,
    fixedAnalysisCount: row._count.analyses,
    resultCount: row._count.results,
    updatedAt: row.updatedAt,
    diligence: parseDiligenceChecklist(row.diligenceChecklist),
    noticeAudit: parseStoredNoticeAudit(row.noticeAudit),
    privatePlate: row.postAuction?.privatePlate ?? null,
    relist,
    tracking: listing && {
      sourceName: listing.source.name,
      lastCheckedAt: listing.lastCheckedAt,
      endsAt: listing.endsAt,
      market:
        marketValue === null || listing.marketValueOrigin === null
          ? null
          : { value: marketValue, origin: listing.marketValueOrigin, refMonth: listing.marketValueRefMonth },
      price,
      fit: price === null ? null : limitFit(price, maxBid),
      bidSteps: lotBidSteps(
        listing.observations.flatMap((observation) =>
          observation.bidCents === null
            ? []
            : [{ observedAt: observation.observedAt, bid: cents(observation.bidCents) }],
        ),
      ),
    },
  };
}

const compareLotSelect = {
  id: true,
  lotNumber: true,
  brand: true,
  model: true,
  vehicleVersion: true,
  modelYear: true,
  manufactureYear: true,
  mileageKm: true,
  isFollowed: true,
  lotUrl: true,
  startingBidCents: true,
  currentBidCents: true,
  currentBidObservedAt: true,
  diligenceChecklist: true,
  noticeAudit: true,
  auction: { select: { id: true, name: true, auctioneer: true, startsAt: true } },
  analyses: {
    orderBy: { version: "desc" },
    take: 2,
    select: {
      id: true,
      status: true,
      version: true,
      fixedAt: true,
      isViable: true,
      maxBidCents: true,
      totalAtMaxBidCents: true,
      marginAtMaxBidCents: true,
      expectedHoldDays: true,
      marketValueCents: true,
      fipeValueCents: true,
    },
  },
  listing: {
    select: {
      status: true,
      url: true,
      endsAt: true,
      mileageKm: true,
      category: true,
      damageLevel: true,
      conditionFlags: true,
      inspectionResult: true,
      fipeCode: true,
      marketValueFipeCode: true,
      vehicleOrigin: true,
      marketValueCents: true,
      marketValueOrigin: true,
      marketValueRefMonth: true,
      source: { select: { name: true } },
    },
  },
  _count: { select: { results: true } },
} satisfies Prisma.LotSelect;

/**
 * Lotes para o comparador lado a lado (`/minhas-analises/comparar`, D-103).
 * Autentica o dono, preserva a ordem pedida até `MAX_COMPARE_LOTS` e omite silenciosamente IDs inexistentes ou alheios.
 */
export async function getLotsForComparison(
  lotIds: readonly string[],
): Promise<{ items: ComparableLotItem[]; now: Date }> {
  const user = await requireUser();
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const id of lotIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    uniqueIds.push(id);
    if (uniqueIds.length >= MAX_COMPARE_LOTS) break;
  }

  const now = new Date();
  if (uniqueIds.length === 0) return { items: [], now };

  const [rows, estimateIndex] = await Promise.all([
    db.lot.findMany({
      where: { id: { in: uniqueIds }, ownerId: user.id },
      select: compareLotSelect,
    }),
    getRecentEstimateIndex(),
  ]);

  const byId = new Map(rows.map((row) => [row.id, row]));
  const items: ComparableLotItem[] = [];

  for (const id of uniqueIds) {
    const row = byId.get(id);
    if (!row) continue;

    const latestFixed = row.analyses.find((analysis) => analysis.status === "fixed");
    const openDraft = row.analyses.find((analysis) => analysis.status === "draft");
    const hasResult = row._count.results > 0;
    const { listing } = row;
    const listingMarketValue = listing?.marketValueCents == null ? null : cents(listing.marketValueCents);
    const fixedFipeValue = latestFixed?.fipeValueCents == null ? null : cents(latestFixed.fipeValueCents);
    const canEstimate =
      !hasResult &&
      (listing === null || (listing.status === "open" && (listing.endsAt === null || listing.endsAt > now)));

    const price: PriceEstimate | null = canEstimate
      ? estimatePrice(
          {
            brand: row.brand,
            model: row.model,
            modelYear: row.modelYear,
            mileageKm: row.mileageKm ?? listing?.mileageKm ?? null,
            category: listing?.category ?? null,
            damageLevel: listing?.damageLevel ?? null,
            fipeCode: listing?.fipeCode ?? listing?.marketValueFipeCode ?? null,
            origin: listing?.vehicleOrigin ?? null,
            marketValue: listingMarketValue ?? fixedFipeValue,
          },
          estimateIndex,
        )
      : null;

    items.push({
      id: row.id,
      lotNumber: row.lotNumber,
      brand: row.brand,
      model: row.model,
      vehicleVersion: row.vehicleVersion,
      modelYear: row.modelYear,
      manufactureYear: row.manufactureYear,
      mileageKm: row.mileageKm ?? listing?.mileageKm ?? null,
      isFollowed: row.isFollowed,
      lotUrl: row.lotUrl,
      auction: row.auction,
      currentBid: row.currentBidCents === null ? null : cents(row.currentBidCents),
      currentBidObservedAt: row.currentBidObservedAt,
      startingBid: row.startingBidCents === null ? null : cents(row.startingBidCents),
      fixedAnalysis:
        latestFixed?.isViable != null && latestFixed.fixedAt
          ? {
              id: latestFixed.id,
              version: latestFixed.version,
              fixedAt: latestFixed.fixedAt,
              isViable: latestFixed.isViable,
              maxBid: latestFixed.maxBidCents === null ? null : cents(latestFixed.maxBidCents),
              totalAtMaxBid: latestFixed.totalAtMaxBidCents === null ? null : cents(latestFixed.totalAtMaxBidCents),
              marginAtMaxBid: latestFixed.marginAtMaxBidCents === null ? null : cents(latestFixed.marginAtMaxBidCents),
              expectedHoldDays: latestFixed.expectedHoldDays,
              marketValue: latestFixed.marketValueCents === null ? null : cents(latestFixed.marketValueCents),
            }
          : null,
      openDraftId: openDraft?.id ?? null,
      hasResult,
      diligence: parseDiligenceChecklist(row.diligenceChecklist),
      noticeCriticalCount: parseStoredNoticeAudit(row.noticeAudit)?.result.counts.critical ?? 0,
      listing: listing
        ? {
            isOpen: listing.status === "open",
            url: listing.url,
            sourceName: listing.source.name,
            endsAt: listing.endsAt,
            damageLevel: listing.damageLevel,
            conditionFlags: listing.conditionFlags,
            inspectionResult: listing.inspectionResult,
            origin: listing.vehicleOrigin,
            marketValue: listingMarketValue,
            marketValueOrigin: listing.marketValueOrigin,
            marketValueRefMonth: listing.marketValueRefMonth,
          }
        : null,
      price,
    });
  }

  return { items, now };
}
