import { getUserPreferences } from "../queries";
import { OnboardingWizard } from "./onboarding-wizard";

/** Exibe o assistente de 1º acesso no dashboard apenas enquanto `onboardingCompletedAt` for nulo (D-101). */
export async function OnboardingBanner() {
  const prefs = await getUserPreferences();
  if (prefs.onboardingCompletedAt !== null) return null;
  return <OnboardingWizard initial={prefs.raw} />;
}
