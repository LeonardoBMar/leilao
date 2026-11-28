"use server";

import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { BUYER_PROFILES } from "@/domain/finance/defaults";
import { bps, cents } from "@/domain/money";
import type { CalibrationPreferencePatch } from "@/domain/research/cost-calibration";
import { type ActionState, failure, formValues, validationError } from "@/lib/action-state";

import {
  markOnboardingCompleted,
  resetUserPreferences,
  upsertUserPreferences,
  type UpsertUserPreferencesError,
} from "./mutations";
import { getUserPreferences } from "./queries";
import { userPreferencesInputSchema } from "./schemas";

const UPSERT_ERRORS = {
  invalid_municipality: "Município não encontrado na base do IBGE.",
} satisfies Record<UpsertUserPreferencesError, string>;

const calibrationPatchSchema = z
  .object({
    documentationCost: z.number().int().min(0).max(2_000_000).optional(),
    riskReserveRateBps: z.number().int().min(0).max(5_000).optional(),
    saleDiscountNoneBps: z.number().int().min(0).max(8_000).optional(),
    saleDiscountSmallBps: z.number().int().min(0).max(8_000).optional(),
    saleDiscountMediumBps: z.number().int().min(0).max(8_000).optional(),
    saleDiscountLargeBps: z.number().int().min(0).max(8_000).optional(),
  })
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), "Nenhum ajuste selecionado.");

function revalidateAffectedRoutes() {
  revalidatePath("/sistema/preferencias");
  revalidatePath("/dashboard");
  revalidatePath("/leiloes");
  revalidatePath("/leiloes/veiculos");
  revalidatePath("/minhas-analises");
  revalidatePath("/monitores");
  revalidatePath("/mercado");
  revalidatePath("/mercado/panorama");
  revalidatePath("/mercado/calibracao");
  refresh();
}

export async function saveUserPreferencesAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = userPreferencesInputSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return validationError(parsed.error, formData);

  const result = await upsertUserPreferences(parsed.data);
  if (!result.ok) {
    return {
      status: "error",
      message: "Revise os campos destacados.",
      fieldErrors: { municipalityIbgeCode: [UPSERT_ERRORS[result.error]] },
      values: formValues(formData),
    };
  }

  revalidateAffectedRoutes();
  return { status: "success", message: "Preferências salvas." };
}

export async function resetUserPreferencesAction(_prev: ActionState): Promise<ActionState> {
  await resetUserPreferences();
  revalidateAffectedRoutes();
  return { status: "success", message: "Preferências restauradas para os padrões do sistema." };
}

/** Aplica ajustes sugeridos pela Calibração 2.0 nas preferências do usuário após confirmação explícita (D-97). */
export async function applyCostCalibrationAction(patch: CalibrationPreferencePatch): Promise<ActionState> {
  const parsed = calibrationPatchSchema.safeParse(patch);
  if (!parsed.success) return failure("Ajustes de calibração inválidos.");

  const { raw } = await getUserPreferences();
  const next = parsed.data;
  const result = await upsertUserPreferences({
    buyerProfile: raw.buyerProfile,
    municipalityIbgeCode: raw.municipalityIbgeCode,
    radiusKm: raw.radiusKm,
    desiredMarginRateBps: raw.desiredMarginRateBps,
    riskReserveRateBps: next.riskReserveRateBps !== undefined ? bps(next.riskReserveRateBps) : raw.riskReserveRateBps,
    documentationCost: next.documentationCost !== undefined ? cents(next.documentationCost) : raw.documentationCost,
    towBase: raw.towBase,
    towPerKm: raw.towPerKm,
    towUnknownDistance: raw.towUnknownDistance,
    saleDiscountNoneBps:
      next.saleDiscountNoneBps !== undefined ? bps(next.saleDiscountNoneBps) : raw.saleDiscountNoneBps,
    saleDiscountSmallBps:
      next.saleDiscountSmallBps !== undefined ? bps(next.saleDiscountSmallBps) : raw.saleDiscountSmallBps,
    saleDiscountMediumBps:
      next.saleDiscountMediumBps !== undefined ? bps(next.saleDiscountMediumBps) : raw.saleDiscountMediumBps,
    saleDiscountLargeBps:
      next.saleDiscountLargeBps !== undefined ? bps(next.saleDiscountLargeBps) : raw.saleDiscountLargeBps,
  });

  if (!result.ok) return failure(UPSERT_ERRORS[result.error]);

  revalidateAffectedRoutes();
  return { status: "success", message: "Ajustes de calibração aplicados às suas preferências." };
}

const onboardingSchema = z.object({
  municipalityIbgeCode: z
    .string()
    .optional()
    .transform((value) => {
      const trimmed = value?.trim() ?? "";
      if (!trimmed) return null;
      const parsed = Number(trimmed);
      return Number.isInteger(parsed) && parsed > 0 ? parsed : Number.NaN;
    })
    .refine((value) => value === null || !Number.isNaN(value), "Município inválido."),
  radiusKm: z
    .string()
    .optional()
    .transform((value) => {
      const trimmed = value?.trim() ?? "";
      if (!trimmed) return null;
      const parsed = Number(trimmed);
      return Number.isInteger(parsed) && parsed >= 25 && parsed <= 1000 ? parsed : Number.NaN;
    })
    .refine((value) => value === null || !Number.isNaN(value), "Raio deve ficar entre 25 e 1.000 km."),
  buyerProfile: z.enum(BUYER_PROFILES).default("reseller"),
  desiredMarginPercent: z
    .string()
    .optional()
    .transform((value) => {
      const trimmed = value?.trim().replace(",", ".") ?? "";
      if (!trimmed) return null;
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) && parsed >= 0 && parsed <= 80 ? bps(Math.round(parsed * 100)) : Number.NaN;
    })
    .refine((value) => value === null || !Number.isNaN(value), "Margem deve ficar entre 0% e 80%."),
  intent: z.enum(["finish", "create_watch"]).default("finish"),
});

/** Salva as escolhas do onboarding de 1º acesso e marca `onboarding_completed_at` (D-101). */
export async function completeOnboardingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = onboardingSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return validationError(parsed.error, formData);

  const { raw } = await getUserPreferences();
  const data = parsed.data;
  const result = await upsertUserPreferences({
    buyerProfile: data.buyerProfile,
    municipalityIbgeCode: data.municipalityIbgeCode,
    radiusKm: data.radiusKm,
    desiredMarginRateBps: data.desiredMarginPercent === null ? null : bps(data.desiredMarginPercent),
    riskReserveRateBps: raw.riskReserveRateBps,
    documentationCost: raw.documentationCost,
    towBase: raw.towBase,
    towPerKm: raw.towPerKm,
    towUnknownDistance: raw.towUnknownDistance,
    saleDiscountNoneBps: raw.saleDiscountNoneBps,
    saleDiscountSmallBps: raw.saleDiscountSmallBps,
    saleDiscountMediumBps: raw.saleDiscountMediumBps,
    saleDiscountLargeBps: raw.saleDiscountLargeBps,
  });
  if (!result.ok) return failure(UPSERT_ERRORS[result.error], formData);

  await markOnboardingCompleted();
  revalidateAffectedRoutes();

  if (data.intent === "create_watch") {
    redirect("/monitores/novo");
  }
  return { status: "success", message: "Configuração inicial salva." };
}

/** Pula o assistente de 1º acesso sem alterar as preferências padrão (D-101). */
export async function skipOnboardingAction(): Promise<ActionState> {
  await markOnboardingCompleted();
  revalidateAffectedRoutes();
  return { status: "success", message: "Você pode ajustar suas preferências a qualquer momento." };
}
