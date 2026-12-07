import "server-only";

import { compareToFixedLimit, roomToFixedLimit } from "@/domain/finance/calculator";
import type { Prisma } from "@/generated/prisma/client";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";

import { toFixedLimit } from "../limit";
import { LOT_GROUPS_PAGE_SIZE, LOT_POSITION_COMPARISONS, type LotFilters, LOTS_PAGE_SIZE } from "../schemas";
import type { LotGroupPage, LotPage } from "../types";
import { listSelect, lotLimitOf, toCents, toListItem } from "./shared";

/**
 * Lotes do usuário que atendem aos filtros. Com `auctionId`, os daquele leilão (inclusive de leilão arquivado, para
 * consulta). Sem `auctionId`, a visão global: ativos = lote e leilão não arquivados (RF-08).
 */
export function lotWhere(
  ownerId: string,
  filters: LotFilters,
  auctionId?: string,
  now = new Date(),
): Prisma.LotWhereInput {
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
  return toFixedLimit(lotLimitOf(row.analyses[0]));
}

/** Lance × limite do lote: a mesma comparação da tela (`compareToFixedLimit`). */
function positionOfProjection(row: PositionProjectionRow) {
  return compareToFixedLimit(limitOfProjection(row), toCents(row.currentBidCents));
}

/** Maior folga primeiro; sem folga calculável (sem limite viável ou sem lance) por último. */
function byRoomProjection(a: PositionProjectionRow, b: PositionProjectionRow): number {
  const roomA = roomToFixedLimit(limitOfProjection(a), toCents(a.currentBidCents));
  const roomB = roomToFixedLimit(limitOfProjection(b), toCents(b.currentBidCents));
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
