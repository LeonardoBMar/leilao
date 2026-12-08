import type { Cents } from "../money";
import type { DamageLevel } from "./condition";
import { fuelOf } from "./criteria";
import { normalizePlaceName, stateCode } from "./place";
import type { ListingStatus } from "./types";

/**
 * Detecção de "Lote Relistado" (D-102): identifica prováveis reaparições do mesmo veículo na mesma fonte
 * a partir dos anúncios já armazenados no catálogo. Puro: sem I/O ou banco.
 *
 * Política conservadora: exige hodômetro positivo dentro de tolerância curta (±50 km), mesma fonte, modelo,
 * ano, nível de dano e local compatível, além de vetos por cor, combustível, FIPE, ano de fabricação e comitente
 * quando informados — evitando falsos positivos em lotes de frota idênticos no mesmo pátio.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Tolerância máxima de quilometragem entre reaparições (manobras de pátio / arredondamento). */
export const RELIST_MAX_MILEAGE_DIFF_KM = 50;

/** Janela máxima para considerar um anúncio anterior como reaparição do mesmo veículo. */
export const RELIST_LOOKBACK_DAYS = 180;

/** Máximo de aparições anteriores mantidas no DTO para exibição detalhada (`count` preserva o total). */
export const RELIST_MAX_APPEARANCES = 5;

export type RelistRecord = {
  id: string;
  sourceId: string;
  externalId: string;
  url: string;
  lotNumber: string | null;
  auctionExternalId: string | null;
  auctionName: string | null;
  vehicleKey: string | null;
  modelYear: number | null;
  manufactureYear: number | null;
  damageLevel: DamageLevel | null;
  mileageKm: number | null;
  municipalityId: number | null;
  city: string | null;
  state: string | null;
  yardName: string | null;
  color: string | null;
  fuel: string | null;
  fipeCode: string | null;
  sellerName: string | null;
  status: ListingStatus;
  currentBid: Cents | null;
  minimumBid: Cents | null;
  finalBid: Cents | null;
  bidCount: number | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
  endsAt: Date | null;
};

export type RelistOutcomeKind =
  "conditional_denied" | "unsold_no_bid" | "unsold_with_bid" | "withdrawn" | "sold_relisted" | "unknown";

export type RelistAppearance = {
  listingId: string;
  url: string;
  lotNumber: string | null;
  auctionName: string | null;
  occurredAt: Date;
  daysAgo: number;
  status: ListingStatus;
  outcomeKind: RelistOutcomeKind;
  lastBid: Cents | null;
  minimumBid: Cents | null;
  bidCount: number | null;
};

export type RelistHistory = {
  /** Quantas vezes anteriores este veículo apareceu na mesma fonte (≥ 1). */
  count: number;
  /** Aparição anterior mais recente (resumo principal no cartão). */
  latest: RelistAppearance;
  /** Histórico ordenado da aparição mais recente para a mais antiga (limitado a `RELIST_MAX_APPEARANCES`). */
  appearances: RelistAppearance[];
};

export type RelistMatchOptions = {
  maxMileageDiffKm?: number;
  lookbackDays?: number;
};

/**
 * Um anúncio só é elegível para detecção de relistagem quando traz os discriminadores mínimos
 * (fonte, chave de veículo, ano-modelo, hodômetro > 0 e alguma referência de cidade/pátio).
 */
export function isRelistEligible(
  record: Pick<
    RelistRecord,
    "sourceId" | "vehicleKey" | "modelYear" | "mileageKm" | "municipalityId" | "city" | "yardName"
  >,
): boolean {
  if (record.sourceId.trim() === "") return false;
  if (record.vehicleKey === null || record.vehicleKey.trim() === "") return false;
  if (record.modelYear === null) return false;
  if (record.mileageKm === null || record.mileageKm <= 0) return false;
  return hasLocation(record);
}

/** Data de referência de um anúncio para ordenação cronológica e janela de busca. */
export function relistReferenceDate(
  record: Pick<RelistRecord, "status" | "endsAt" | "lastSeenAt" | "firstSeenAt">,
): Date {
  // Lote retirado antes do fim previsto usa `lastSeenAt` para não exibir data futura como "hoje".
  if (
    record.status === "withdrawn" &&
    record.endsAt !== null &&
    record.endsAt.getTime() > record.lastSeenAt.getTime()
  ) {
    return record.lastSeenAt;
  }
  return record.endsAt ?? record.lastSeenAt ?? record.firstSeenAt;
}

/** Corte inferior da janela de busca de reaparições. */
export function relistLookbackCutoff(reference: Date, lookbackDays = RELIST_LOOKBACK_DAYS): Date {
  return new Date(reference.getTime() - lookbackDays * DAY_MS);
}

/** Verifica se `candidate` é uma provável aparição anterior de `target` na mesma fonte. */
export function matchesRelistCandidate(
  target: RelistRecord,
  candidate: RelistRecord,
  options: RelistMatchOptions = {},
): boolean {
  if (candidate.id === target.id || candidate.externalId === target.externalId) return false;
  if (!isRelistEligible(target) || !isRelistEligible(candidate)) return false;

  const maxMileageDiffKm = options.maxMileageDiffKm ?? RELIST_MAX_MILEAGE_DIFF_KM;
  const lookbackDays = options.lookbackDays ?? RELIST_LOOKBACK_DAYS;
  if (!hasMatchingVehicleCore(target, candidate, maxMileageDiffKm)) return false;

  const targetRef = relistReferenceDate(target);
  const candidateRef = relistReferenceDate(candidate);
  if (!fitsRelistTimeWindow(targetRef, candidateRef, lookbackDays)) return false;
  if (isSameAuctionEvent(target, candidate, targetRef, candidateRef)) return false;
  if (isSimultaneousListing(target, candidate)) return false;
  if (!matchesLocation(target, candidate)) return false;
  return !hasConflictingAttribute(target, candidate);
}

function hasMatchingVehicleCore(target: RelistRecord, candidate: RelistRecord, maxMileageDiffKm: number): boolean {
  if (candidate.sourceId !== target.sourceId) return false;
  if (candidate.vehicleKey !== target.vehicleKey) return false;
  if (candidate.modelYear !== target.modelYear) return false;
  if (candidate.damageLevel !== target.damageLevel) return false;
  if (target.mileageKm === null || candidate.mileageKm === null) return false;
  return Math.abs(candidate.mileageKm - target.mileageKm) <= maxMileageDiffKm;
}

function fitsRelistTimeWindow(targetRef: Date, candidateRef: Date, lookbackDays: number): boolean {
  const candidateMs = candidateRef.getTime();
  if (candidateMs >= targetRef.getTime()) return false;
  return candidateMs >= relistLookbackCutoff(targetRef, lookbackDays).getTime();
}

function isSameAuctionEvent(
  target: RelistRecord,
  candidate: RelistRecord,
  targetRef: Date,
  candidateRef: Date,
): boolean {
  // Mesmo leilão = dois lotes distintos no mesmo pregão, nunca relistagem.
  if (
    target.auctionExternalId !== null &&
    candidate.auctionExternalId !== null &&
    target.auctionExternalId === candidate.auctionExternalId
  ) {
    return true;
  }
  // Sem `auctionExternalId` em algum lado, rejeita mesmo nome de pregão em datas quase simultâneas (≤ 2 dias).
  if (target.auctionExternalId !== null && candidate.auctionExternalId !== null) return false;
  const targetAuction = normalizedText(target.auctionName);
  const candidateAuction = normalizedText(candidate.auctionName);
  return (
    targetAuction !== null &&
    candidateAuction !== null &&
    targetAuction === candidateAuction &&
    targetRef.getTime() - candidateRef.getTime() <= 2 * DAY_MS
  );
}

function isSimultaneousListing(target: RelistRecord, candidate: RelistRecord): boolean {
  // Se o candidato ainda não havia encerrado quando o alvo surgiu, são dois veículos coexistindo (exceção: `withdrawn`
  // pode ser retirado antes do `endsAt` original e republicado em seguida).
  if (candidate.status === "open") {
    return candidate.endsAt === null || candidate.endsAt.getTime() >= target.firstSeenAt.getTime();
  }
  if (candidate.status === "withdrawn") return false;
  return candidate.endsAt !== null && candidate.endsAt.getTime() >= target.firstSeenAt.getTime();
}

/** Traduz o status e os lances de uma aparição anterior para o desfecho exibido no bloco "Já apareceu antes". */
export function classifyRelistOutcome(
  candidate: Pick<RelistRecord, "status" | "finalBid" | "currentBid" | "minimumBid">,
): { outcomeKind: RelistOutcomeKind; lastBid: Cents | null; minimumBid: Cents | null } {
  const lastBid = positive(candidate.finalBid) ?? positive(candidate.currentBid);
  const minimumBid = positive(candidate.minimumBid);

  switch (candidate.status) {
    case "conditional":
      return { outcomeKind: "conditional_denied", lastBid, minimumBid };
    case "unsold":
      return { outcomeKind: lastBid !== null ? "unsold_with_bid" : "unsold_no_bid", lastBid, minimumBid };
    case "withdrawn":
      return { outcomeKind: "withdrawn", lastBid, minimumBid };
    case "sold":
      return { outcomeKind: "sold_relisted", lastBid, minimumBid };
    case "unknown":
    case "open":
      return { outcomeKind: "unknown", lastBid, minimumBid };
  }
}

/**
 * Monta o histórico de reaparições anteriores de `target` a partir dos candidatos da mesma fonte.
 * Retorna `null` quando não há nenhuma aparição anterior compatível.
 */
export function detectRelistHistory(
  target: RelistRecord,
  candidates: readonly RelistRecord[],
  now: Date,
  options: RelistMatchOptions = {},
): RelistHistory | null {
  if (!isRelistEligible(target)) return null;

  const matched = candidates
    .filter((candidate) => matchesRelistCandidate(target, candidate, options))
    .sort((a, b) => relistReferenceDate(b).getTime() - relistReferenceDate(a).getTime());

  if (matched.length === 0) return null;

  const appearances: RelistAppearance[] = matched.map((candidate) => {
    const occurredAt = relistReferenceDate(candidate);
    const daysAgo = Math.max(0, Math.floor((now.getTime() - occurredAt.getTime()) / DAY_MS));
    const { outcomeKind, lastBid, minimumBid } = classifyRelistOutcome(candidate);
    return {
      listingId: candidate.id,
      url: candidate.url,
      lotNumber: candidate.lotNumber,
      auctionName: candidate.auctionName,
      occurredAt,
      daysAgo,
      status: candidate.status,
      outcomeKind,
      lastBid,
      minimumBid,
      bidCount: candidate.bidCount,
    };
  });

  const latest = appearances[0];
  if (!latest) return null;

  return {
    count: appearances.length,
    latest,
    appearances: appearances.slice(0, RELIST_MAX_APPEARANCES),
  };
}

function hasLocation(record: Pick<RelistRecord, "municipalityId" | "city" | "yardName">): boolean {
  return record.municipalityId !== null || nonEmpty(record.city) || nonEmpty(record.yardName);
}

function matchesLocation(target: RelistRecord, candidate: RelistRecord): boolean {
  // Divergência explícita de UF sempre veta, mesmo quando o nome do pátio coincide (ex.: "Pátio Central" SP vs PR).
  const targetState = normalizedState(target.state);
  const candidateState = normalizedState(candidate.state);
  if (targetState !== null && candidateState !== null && targetState !== candidateState) {
    return false;
  }

  let comparedAny = false;

  // Se ambos informam pátio, precisam coincidir (diferencia pátios distintos na mesma cidade).
  const targetYard = normalizedText(target.yardName);
  const candidateYard = normalizedText(candidate.yardName);
  if (targetYard !== null && candidateYard !== null) {
    if (targetYard !== candidateYard) return false;
    comparedAny = true;
  }

  // Município IBGE tem precedência sobre texto livre de cidade.
  if (target.municipalityId !== null && candidate.municipalityId !== null) {
    if (target.municipalityId !== candidate.municipalityId) return false;
    comparedAny = true;
  } else {
    const targetCity = normalizedText(target.city);
    const candidateCity = normalizedText(candidate.city);
    if (targetCity !== null && candidateCity !== null) {
      if (targetCity !== candidateCity) return false;
      comparedAny = true;
    }
  }

  return comparedAny;
}

function hasConflictingAttribute(target: RelistRecord, candidate: RelistRecord): boolean {
  if (
    target.manufactureYear !== null &&
    candidate.manufactureYear !== null &&
    target.manufactureYear !== candidate.manufactureYear
  ) {
    return true;
  }

  const targetColor = normalizedText(target.color);
  const candidateColor = normalizedText(candidate.color);
  if (targetColor !== null && candidateColor !== null && targetColor !== candidateColor) return true;

  const targetFuel = fuelOf(target.fuel);
  const candidateFuel = fuelOf(candidate.fuel);
  if (targetFuel !== null && candidateFuel !== null && targetFuel !== candidateFuel) return true;

  const targetFipe = normalizedFipeCode(target.fipeCode);
  const candidateFipe = normalizedFipeCode(candidate.fipeCode);
  if (targetFipe !== null && candidateFipe !== null && targetFipe !== candidateFipe) return true;

  const targetSeller = normalizedText(target.sellerName);
  const candidateSeller = normalizedText(candidate.sellerName);
  if (targetSeller !== null && candidateSeller !== null && targetSeller !== candidateSeller) return true;

  return false;
}

function normalizedText(value: string | null): string | null {
  if (value === null) return null;
  const normalized = normalizePlaceName(value);
  return normalized === "" ? null : normalized;
}

function normalizedState(value: string | null): string | null {
  if (value === null) return null;
  return stateCode(value) ?? normalizedText(value);
}

function normalizedFipeCode(value: string | null): string | null {
  if (value === null) return null;
  const compact = value.replace(/[\s-]+/g, "").toUpperCase();
  return compact === "" ? null : compact;
}

function nonEmpty(value: string | null): boolean {
  return normalizedText(value) !== null;
}

function positive(value: Cents | null): Cents | null {
  return value !== null && value > 0 ? value : null;
}
