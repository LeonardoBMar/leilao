/**
 * Valor de mercado casado na tabela FIPE oficial para anúncio cuja fonte não informa (D-47; plano em
 * docs/PLANO-VALOR-MERCADO.md §3). Barril fino reexportando os submódulos em `./fipe/*` e `./market-value`.
 */

export { matchFipeBrand, matchFipeBrands, resolveFipeBrandAndModel } from "./fipe/brand-match";
export { isOutOfFipeVehicle } from "./fipe/brand-tables";
export { chooseFipeModels, MAX_FAMILY_CANDIDATES } from "./fipe/model-match";
export { versionTokens } from "./fipe/model-tokens";
export {
  fipeVehicleIdentity,
  MATCHER_CHANGES,
  MATCHER_VERSION,
  MAX_FAMILY_SPREAD,
  needsRematch,
  rematchAllBelow,
  settleFipeValue,
} from "./fipe/settlement";
export {
  FIPE_MIN_YEAR,
  fipeFuelCodes,
  fipeReferenceMonth,
  fipeVehicleType,
  fipeVehicleTypes,
  monthOf,
  parseFipeMonth,
  pickFipeTable,
} from "./fipe/tables";
export {
  type FipeMatch,
  type FipeMatchModel,
  type FipeModelChoice,
  type FipeOption,
  type FipeTable,
  type FipeValue,
  type FipeVehicle,
  type FipeVehicleIdentity,
  type FipeVehicleType,
  isRealFipeDivergence,
  NON_FIPE_REASONS,
  type NonFipeReason,
} from "./fipe/types";
export {
  MARKET_VALUE_ORIGINS,
  marketValueOnSave,
  type MarketValueOrigin,
  MIN_PLAUSIBLE_MARKET_VALUE_CENTS,
} from "./market-value";
