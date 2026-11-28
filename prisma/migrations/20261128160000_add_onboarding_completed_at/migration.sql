-- Adiciona onboarding_completed_at em user_preferences (D-101) e marca contas já configuradas como concluídas.
ALTER TABLE "user_preferences" ADD COLUMN "onboarding_completed_at" TIMESTAMPTZ(3);

UPDATE "user_preferences"
SET "onboarding_completed_at" = now()
WHERE "onboarding_completed_at" IS NULL;
