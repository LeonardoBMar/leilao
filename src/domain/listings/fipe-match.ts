/**
 * Valor de mercado casado na tabela FIPE oficial para anúncio cuja fonte não informa (D-47; plano em
 * docs/PLANO-VALOR-MERCADO.md §3). Barril fino reexportando a API pública de `./fipe/*` e `./market-value`.
 */

export { resolveFipeBrandAndModel } from "./fipe/brand-match";
export { isOutOfFipeVehicle } from "./fipe/brand-tables";
export { chooseFipeModels, MAX_FAMILY_CANDIDATES } from "./fipe/model-match";
export {
  fipeVehicleIdentity,
  MATCHER_CHANGES,
  MATCHER_VERSION,
  needsRematch,
  rematchAllBelow,
  settleFipeValue,
} from "./fipe/settlement";
export { fipeFuelCodes, fipeReferenceMonth, fipeVehicleTypes, monthOf, pickFipeTable } from "./fipe/tables";
export {
  type FipeMatch,
  type FipeMatchModel,
  type FipeOption,
  type FipeTable,
  type FipeValue,
  type FipeVehicleIdentity,
  type FipeVehicleType,
  isRealFipeDivergence,
  NON_FIPE_REASONS,
} from "./fipe/types";
export {
  MARKET_VALUE_ORIGINS,
  marketValueOnSave,
  type MarketValueOrigin,
  MIN_PLAUSIBLE_MARKET_VALUE_CENTS,
} from "./market-value";
