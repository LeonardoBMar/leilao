import type { DamageLevel } from "@/domain/listings/condition";
import type { PriceEstimate } from "@/domain/listings/estimates";
import type { MarketValueOrigin } from "@/domain/listings/market-value";
import type { Bps, Cents } from "@/domain/money";

export const IMPORT_PARSER_IDS = ["copart", "sodre", "freitas", "milan", "loop", "vip", "palacio", "generic"] as const;

export type ImportParserId = (typeof IMPORT_PARSER_IDS)[number];

export type ImportConfidence = "high" | "medium" | "low";

export type ParsedExternalLot = {
  parserId: ImportParserId;
  auctioneer: string;
  auctionName: string | null;
  lotNumber: string | null;
  brand: string | null;
  model: string | null;
  vehicleVersion: string | null;
  manufactureYear: number | null;
  modelYear: number | null;
  mileageKm: number | null;
  fuel: string | null;
  damageLevel: DamageLevel | null;
  currentBidCents: Cents | null;
  commissionRateBps: Bps | null;
  otherFeesCents: Cents | null;
  city: string | null;
  state: string | null;
  startsAtIso: string | null;
  lotUrl: string | null;
  notes: string | null;
  isMotorcycle: boolean;
  confidence: ImportConfidence;
};

/** Prévia do Importador Universal retornada pelo Passo 1 (D-98). */
export type ImportPreviewResult = {
  parsed: ParsedExternalLot;
  suggestedLotNumber: string;
  fipe: {
    value: Cents;
    fipeCode: string | null;
    refMonth: Date;
    origin: Extract<MarketValueOrigin, "fipe_version" | "fipe_family">;
    label: string;
  } | null;
  market: PriceEstimate | null;
};

export type AuctioneerProfile = {
  id: Exclude<ImportParserId, "generic">;
  name: string;
  hosts: readonly string[];
  textPatterns: readonly RegExp[];
  defaultCommissionBps: Bps;
};

export type StructuredMeta = {
  title: string | null;
  description: string | null;
  brand: string | null;
  model: string | null;
  modelYear: number | null;
  mileageKm: number | null;
  priceCents: Cents | null;
  url: string | null;
};
