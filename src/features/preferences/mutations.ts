import "server-only";

import { DEFAULT_BUYER_PROFILE } from "@/domain/finance/defaults";
import { err, ok, type Result } from "@/lib/result";
import { requireUser } from "@/server/auth";
import { db } from "@/server/db";

import type { UserPreferencesInput } from "./schemas";

export type UpsertUserPreferencesError = "invalid_municipality";

function hasAnyValue(
  input: UserPreferencesInput,
  normalizedBuyerProfile: UserPreferencesInput["buyerProfile"],
): boolean {
  return (
    normalizedBuyerProfile !== null ||
    input.municipalityIbgeCode !== null ||
    input.radiusKm !== null ||
    input.desiredMarginRateBps !== null ||
    input.riskReserveRateBps !== null ||
    input.documentationCost !== null ||
    input.towBase !== null ||
    input.towPerKm !== null ||
    input.towUnknownDistance !== null ||
    input.saleDiscountNoneBps !== null ||
    input.saleDiscountSmallBps !== null ||
    input.saleDiscountMediumBps !== null ||
    input.saleDiscountLargeBps !== null
  );
}

export async function upsertUserPreferences(
  input: UserPreferencesInput,
): Promise<Result<void, UpsertUserPreferencesError>> {
  const user = await requireUser();

  if (input.municipalityIbgeCode !== null) {
    const exists = await db.municipality.findUnique({
      where: { ibgeCode: input.municipalityIbgeCode },
      select: { ibgeCode: true },
    });
    if (!exists) return err("invalid_municipality");
  }

  const buyerProfile = input.buyerProfile === DEFAULT_BUYER_PROFILE ? null : input.buyerProfile;

  const data = {
    buyerProfile,
    municipalityIbgeCode: input.municipalityIbgeCode,
    radiusKm: input.radiusKm,
    desiredMarginRateBps: input.desiredMarginRateBps,
    riskReserveRateBps: input.riskReserveRateBps,
    documentationCost: input.documentationCost,
    towBase: input.towBase,
    towPerKm: input.towPerKm,
    towUnknownDistance: input.towUnknownDistance,
    saleDiscountNoneBps: input.saleDiscountNoneBps,
    saleDiscountSmallBps: input.saleDiscountSmallBps,
    saleDiscountMediumBps: input.saleDiscountMediumBps,
    saleDiscountLargeBps: input.saleDiscountLargeBps,
  };

  if (!hasAnyValue(input, buyerProfile)) {
    // Preserva `onboardingCompletedAt` se já concluído, limpando apenas as sobrescritas (D-101).
    const existing = await db.userPreference.findUnique({
      where: { ownerId: user.id },
      select: { onboardingCompletedAt: true },
    });
    if (existing?.onboardingCompletedAt) {
      await db.userPreference.update({ where: { ownerId: user.id }, data });
    } else {
      await db.userPreference.deleteMany({ where: { ownerId: user.id } });
    }
    return ok(undefined);
  }

  await db.userPreference.upsert({
    where: { ownerId: user.id },
    create: { ownerId: user.id, onboardingCompletedAt: new Date(), ...data },
    update: data,
  });

  return ok(undefined);
}

/** Marca o onboarding de 1º acesso como concluído (D-101), preservando quaisquer preferências existentes. */
export async function markOnboardingCompleted(): Promise<void> {
  const user = await requireUser();
  const now = new Date();
  await db.userPreference.upsert({
    where: { ownerId: user.id },
    create: { ownerId: user.id, onboardingCompletedAt: now },
    update: { onboardingCompletedAt: now },
  });
}

export async function resetUserPreferences(): Promise<void> {
  const user = await requireUser();
  const existing = await db.userPreference.findUnique({
    where: { ownerId: user.id },
    select: { onboardingCompletedAt: true },
  });
  if (existing?.onboardingCompletedAt) {
    await db.userPreference.update({
      where: { ownerId: user.id },
      data: {
        buyerProfile: null,
        municipalityIbgeCode: null,
        radiusKm: null,
        desiredMarginRateBps: null,
        riskReserveRateBps: null,
        documentationCost: null,
        towBase: null,
        towPerKm: null,
        towUnknownDistance: null,
        saleDiscountNoneBps: null,
        saleDiscountSmallBps: null,
        saleDiscountMediumBps: null,
        saleDiscountLargeBps: null,
      },
    });
    return;
  }
  await db.userPreference.deleteMany({ where: { ownerId: user.id } });
}
