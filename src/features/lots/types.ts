import type { ImportPreviewResult } from "@/domain/import/universal";
import type { ConditionFlag, DamageLevel, InspectionResult } from "@/domain/listings/condition";
import type { LimitFit, PriceEstimate } from "@/domain/listings/estimates";
import type { MarketValueOrigin } from "@/domain/listings/market-value";
import type { VehicleOrigin } from "@/domain/listings/origin";
import type { RelistHistory } from "@/domain/listings/relist";
import type { LotBidStep } from "@/domain/lots/bid-history";
import type { DiligenceChecklist } from "@/domain/lots/diligence";
import type { NoticeAuditResult } from "@/domain/lots/notice-audit";
import type { Cents } from "@/domain/money";

export type { ImportPreviewResult };

/** Auditoria determinística de edital persistida em `lots.notice_audit` (D-97). */
export type StoredNoticeAudit = {
  auditedAt: string;
  sourceLabel: string;
  result: NoticeAuditResult;
};

/** Limite da análise fixada mais recente do lote. */
export type LotLimit = { isViable: boolean; maxBid: Cents | null; version: number; fixedAt: Date };

export type LotAuctionRef = { id: string; name: string; startsAt: Date; archivedAt: Date | null };

export type LotListItem = {
  id: string;
  lotNumber: string;
  brand: string;
  model: string;
  vehicleVersion: string | null;
  modelYear: number;
  isFollowed: boolean;
  currentBid: Cents | null;
  currentBidObservedAt: Date | null;
  archivedAt: Date | null;
  auction: LotAuctionRef;
  limit: LotLimit | null;
  openDraftId: string | null;
  hasResult: boolean;
};

export type LotPage = { items: LotListItem[]; total: number; page: number; pageSize: number };

/** Metadados mínimos do anúncio ligado usados para estimar o lance provável dos acompanhados (D-85). */
export type FollowedLotListingMeta = {
  isOpen: boolean;
  url: string;
  endsAt: Date | null;
  mileageKm: number | null;
  category: string | null;
  damageLevel: DamageLevel | null;
  fipeCode: string | null;
  origin: VehicleOrigin | null;
  marketValue: Cents | null;
};

/** Lote acompanhado base (DTO compartilhado entre sidebar e dashboard, D-85). */
export type FollowedLotBase = LotListItem & {
  lotUrl: string | null;
  listing: FollowedLotListingMeta | null;
};

/** Lote acompanhado no dashboard (D-44): fim do anúncio ligado e o provável frente ao limite fixado. */
export type FollowedLotItem = LotListItem & {
  /** Fim do anúncio ligado; nulo em lote manual ou anúncio sem data. */
  endsAt: Date | null;
  /** Só com anúncio aberto ligado (D-36); `insufficient` diz quantos comparáveis faltam. */
  price: PriceEstimate | null;
  fit: LimitFit | null;
};

export type FollowedLotsOverview = {
  items: FollowedLotItem[];
  /** Com o provável acima do limite fixado. */
  aboveLimit: number;
  now: Date;
};

/** Leilão do usuário com os lotes que atendem aos filtros ("Minhas análises" por leilão). */
export type LotAuctionGroup = {
  auction: LotAuctionRef & {
    auctioneer: string;
    /** Leilão do catálogo de onde veio ("Adicionar à análise"), com o total de lotes coletados. */
    catalog: { sourceId: string; externalId: string; total: number } | null;
  };
  lots: LotListItem[];
};

export type LotGroupPage = { groups: LotAuctionGroup[]; total: number; page: number; pageSize: number };

export type LotDetail = LotListItem & {
  manufactureYear: number | null;
  mileageKm: number | null;
  startingBid: Cents | null;
  lotUrl: string | null;
  notes: string | null;
  fixedAnalysisCount: number;
  resultCount: number;
  updatedAt: Date;
  /** Checklist de diligência pré-lance (D-97). */
  diligence: DiligenceChecklist;
  /** Última auditoria determinística de edital salva neste lote (D-97). */
  noticeAudit: StoredNoticeAudit | null;
  /** Placa privada registrada no pós-arremate, para atalhos públicos de verificação (D-97). */
  privatePlate: string | null;
  /** Prováveis reaparições anteriores do mesmo veículo na mesma fonte (D-102). */
  relist: RelistHistory | null;
  /** Anúncio coletado ligado ao lote: o coletor mantém o lance atual (etapa 3). */
  tracking: {
    sourceName: string;
    lastCheckedAt: Date;
    endsAt: Date | null;
    /** Valor de mercado do anúncio, com a origem (D-47). */
    market: { value: Cents; origin: MarketValueOrigin; refMonth: Date | null } | null;
    /** Provável lance final, só com o anúncio aberto (D-36). */
    price: PriceEstimate | null;
    fit: LimitFit | null;
    /** Evolução de lances observados pelo coletor no anúncio ligado (D-87). */
    bidSteps: LotBidStep[];
  } | null;
};

export type ComparableLotAnalysis = {
  id: string;
  version: number;
  fixedAt: Date;
  isViable: boolean;
  maxBid: Cents | null;
  totalAtMaxBid: Cents | null;
  marginAtMaxBid: Cents | null;
  expectedHoldDays: number | null;
  marketValue: Cents | null;
};

export type ComparableLotListing = {
  isOpen: boolean;
  url: string;
  sourceName: string;
  endsAt: Date | null;
  damageLevel: DamageLevel | null;
  conditionFlags: ConditionFlag[];
  inspectionResult: InspectionResult | null;
  origin: VehicleOrigin | null;
  marketValue: Cents | null;
  marketValueOrigin: MarketValueOrigin | null;
  marketValueRefMonth: Date | null;
};

/** Lote candidato no comparador lado a lado (D-103). */
export type ComparableLotItem = {
  id: string;
  lotNumber: string;
  brand: string;
  model: string;
  vehicleVersion: string | null;
  modelYear: number;
  manufactureYear: number | null;
  mileageKm: number | null;
  isFollowed: boolean;
  lotUrl: string | null;
  auction: {
    id: string;
    name: string;
    auctioneer: string;
    startsAt: Date;
  };
  currentBid: Cents | null;
  currentBidObservedAt: Date | null;
  startingBid: Cents | null;
  fixedAnalysis: ComparableLotAnalysis | null;
  openDraftId: string | null;
  hasResult: boolean;
  diligence: DiligenceChecklist;
  noticeCriticalCount: number;
  listing: ComparableLotListing | null;
  price: PriceEstimate | null;
};
