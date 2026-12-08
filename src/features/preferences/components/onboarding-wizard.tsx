"use client";

import { ArrowLeft, ArrowRight, Check, MapPin, Radar, SlidersHorizontal, Sparkles } from "lucide-react";
import { type KeyboardEvent, useActionState, useState } from "react";

import { Badge, Button, Card, Field, FieldDescription, FieldError, FieldLabel, Input } from "@/components/ui";
import { useActionToast } from "@/components/ui/use-action-toast";
import type { BuyerProfile } from "@/domain/finance/defaults";
import type { ActionState } from "@/lib/action-state";
import { cn } from "@/lib/utils";

import { completeOnboardingAction, skipOnboardingAction } from "../actions";
import type { RawUserPreferences } from "../types";
import { MunicipalityPicker } from "./municipality-picker";

const PROFILE_OPTIONS: readonly {
  value: BuyerProfile;
  title: string;
  description: string;
  marginHint: string;
}[] = [
  {
    value: "reseller",
    title: "Revendedor",
    description: "Compra para revenda com giro de capital, custos de venda e impostos.",
    marginHint: "Margem padrão: 15%",
  },
  {
    value: "advisor",
    title: "Assessor / Consultor",
    description: "Analisa lotes e gera dossiês de viabilidade para terceiros.",
    marginHint: "Margem padrão: 10%",
  },
  {
    value: "personal",
    title: "Uso próprio",
    description: "Busca desconto frente à FIPE sem custos de revenda ou lucro-alvo.",
    marginHint: "Margem padrão: 0%",
  },
];

const RADIUS_OPTIONS = [100, 150, 250, 400, 500] as const;

type WizardStep = 1 | 2 | 3;

function errorStepOf(state: ActionState): WizardStep | null {
  if (state.status !== "error" || !state.fieldErrors) return null;
  if (state.fieldErrors.municipalityIbgeCode || state.fieldErrors.radiusKm) return 1;
  if (state.fieldErrors.desiredMarginPercent || state.fieldErrors.buyerProfile) return 2;
  return null;
}

/**
 * Assistente rápido de 3 passos no 1º acesso (≤ 45s, D-101):
 * 1) Região-base (município IBGE + raio)
 * 2) Perfil operacional + margem opcional
 * 3) Criar 1º monitor ou concluir direto para o painel
 */
export function OnboardingWizard({ initial }: { initial: RawUserPreferences }) {
  const [radiusKm, setRadiusKm] = useState<number>(initial.radiusKm ?? 150);
  const [profile, setProfile] = useState<BuyerProfile>(initial.buyerProfile ?? "reseller");
  const [marginText, setMarginText] = useState<string>(
    initial.desiredMarginRateBps !== null ? String(initial.desiredMarginRateBps / 100).replace(".", ",") : "",
  );
  const [state, formAction, isSubmitting] = useActionState<ActionState, FormData>(completeOnboardingAction, {
    status: "idle",
  });
  const [stepState, setStepState] = useState<{ forState: ActionState; value: WizardStep }>({
    forState: state,
    value: 1,
  });
  const { isPending: isSkipping, run: runSkip } = useActionToast();

  // Quando o servidor retorna erro de campo em um passo anterior, volta automaticamente para esse passo sem useEffect.
  const step: WizardStep = stepState.forState === state ? stepState.value : (errorStepOf(state) ?? stepState.value);
  const setStep = (next: WizardStep) => setStepState({ forState: state, value: next });

  const municipalityError = state.status === "error" ? state.fieldErrors?.municipalityIbgeCode?.[0] : undefined;
  const marginError = state.status === "error" ? state.fieldErrors?.desiredMarginPercent?.[0] : undefined;

  function handleFormKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Enter" || step >= 3) return;
    const target = event.target;
    if (target instanceof HTMLInputElement) {
      event.preventDefault();
      setStep(step === 1 ? 2 : 3);
    }
  }

  return (
    <Card variant="summary" className="grid gap-5 border-accent/30 bg-accent-subtle/20 p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles aria-hidden="true" className="size-4 text-accent" />
            <h2 className="text-heading-3 text-foreground">Configuração inicial rápida</h2>
            <Badge variant="outline" className="font-mono tabular-nums">
              Passo {step} de 3
            </Badge>
          </div>
          <p className="text-caption text-muted">
            Ajuste sua região-base e seu perfil em menos de 1 minuto para personalizar sugestões, frete e margens.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isSkipping || isSubmitting}
          onClick={() => runSkip(() => skipOnboardingAction())}
        >
          {isSkipping ? "Pulando…" : "Pular por agora"}
        </Button>
      </div>

      <form action={formAction} onKeyDown={handleFormKeyDown} className="grid gap-5">
        <input type="hidden" name="radiusKm" value={radiusKm} />
        <input type="hidden" name="buyerProfile" value={profile} />

        {/* Passo 1: Região-base */}
        <div className={cn("grid gap-4", step !== 1 && "hidden")}>
          <div className="flex items-center gap-2 text-label font-semibold text-foreground">
            <MapPin aria-hidden="true" className="size-4 text-muted" />
            1. Onde você busca veículos?
          </div>
          <MunicipalityPicker
            initialIbgeCode={initial.municipalityIbgeCode}
            initialLabel={initial.municipalityLabel}
            error={municipalityError}
          />
          <div className="grid gap-1.5">
            <p className="text-label font-medium text-foreground">Raio de busca a partir da sua cidade</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Raio de busca em quilômetros">
              {RADIUS_OPTIONS.map((km) => (
                <button
                  key={km}
                  type="button"
                  aria-pressed={radiusKm === km}
                  onClick={() => setRadiusKm(km)}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-label font-medium tabular-nums transition-colors",
                    radiusKm === km
                      ? "border-primary bg-primary text-surface"
                      : "border-border bg-surface text-foreground-secondary hover:bg-surface-subtle",
                  )}
                >
                  {km} km
                </button>
              ))}
            </div>
          </div>
        </div>

        <OnboardingProfileStep
          visible={step === 2}
          profile={profile}
          onSelectProfile={setProfile}
          marginText={marginText}
          onMarginChange={setMarginText}
          marginError={marginError}
        />

        {/* Passo 3: Criar 1º monitor ou ir ao painel */}
        <div className={cn("grid gap-3", step !== 3 && "hidden")}>
          <div className="flex items-center gap-2 text-label font-semibold text-foreground">
            <Radar aria-hidden="true" className="size-4 text-muted" />
            3. Tudo pronto — quer criar seu 1º monitor?
          </div>
          <p className="text-body text-foreground-secondary">
            Monitores avisam automaticamente quando entra um veículo no catálogo dentro do modelo, ano, km e teto de
            preço que você procura.
          </p>
        </div>

        {state.status === "error" && state.message ? (
          <p role="alert" className="text-caption font-medium text-error">
            {state.message}
          </p>
        ) : null}

        <OnboardingFooter step={step} isSubmitting={isSubmitting} onStepChange={setStep} />
      </form>
    </Card>
  );
}

function OnboardingProfileStep({
  visible,
  profile,
  onSelectProfile,
  marginText,
  onMarginChange,
  marginError,
}: {
  visible: boolean;
  profile: BuyerProfile;
  onSelectProfile: (profile: BuyerProfile) => void;
  marginText: string;
  onMarginChange: (next: string) => void;
  marginError: string | undefined;
}) {
  return (
    <div className={cn("grid gap-4", !visible && "hidden")}>
      <div className="flex items-center gap-2 text-label font-semibold text-foreground">
        <SlidersHorizontal aria-hidden="true" className="size-4 text-muted" />
        2. Como você opera em leilões?
      </div>
      <div className="grid gap-2.5 sm:grid-cols-3">
        {PROFILE_OPTIONS.map((option) => {
          const active = profile === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectProfile(option.value)}
              className={cn(
                "grid content-start gap-1 rounded-md border p-3 text-left transition-colors",
                active
                  ? "border-primary bg-surface ring-1 ring-primary"
                  : "border-border bg-surface hover:bg-surface-subtle",
              )}
            >
              <span className="text-label font-semibold text-foreground">{option.title}</span>
              <span className="text-caption text-muted">{option.description}</span>
              <span className="mt-1 font-mono text-caption text-foreground-secondary">{option.marginHint}</span>
            </button>
          );
        })}
      </div>
      <Field className="max-w-xs">
        <FieldLabel htmlFor="onboarding-margin">Margem desejada personalizada (opcional, %)</FieldLabel>
        <Input
          id="onboarding-margin"
          name="desiredMarginPercent"
          type="text"
          inputMode="decimal"
          placeholder="Deixe vazio para usar o padrão do perfil"
          value={marginText}
          onChange={(event) => onMarginChange(event.target.value)}
          aria-invalid={marginError ? true : undefined}
          aria-describedby={marginError ? "onboarding-margin-error" : undefined}
        />
        {marginError ? <FieldError id="onboarding-margin-error">{marginError}</FieldError> : null}
        <FieldDescription>
          Você pode detalhar guincho, documentação e descontos depois em Preferências.
        </FieldDescription>
      </Field>
    </div>
  );
}

function OnboardingFooter({
  step,
  isSubmitting,
  onStepChange,
}: {
  step: WizardStep;
  isSubmitting: boolean;
  onStepChange: (step: WizardStep) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
      {step > 1 ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={isSubmitting}
          onClick={() => onStepChange(step === 3 ? 2 : 1)}
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          Voltar
        </Button>
      ) : (
        <span />
      )}

      <div className="flex flex-wrap items-center gap-2">
        {step < 3 ? (
          <Button type="button" size="sm" onClick={() => onStepChange(step === 1 ? 2 : 3)}>
            Continuar
            <ArrowRight aria-hidden="true" className="size-3.5" />
          </Button>
        ) : (
          <>
            <Button type="submit" name="intent" value="finish" variant="secondary" size="sm" disabled={isSubmitting}>
              <Check aria-hidden="true" className="size-3.5" />
              {isSubmitting ? "Salvando…" : "Salvar e ir ao painel"}
            </Button>
            <Button type="submit" name="intent" value="create_watch" size="sm" disabled={isSubmitting}>
              <Radar aria-hidden="true" className="size-3.5" />
              {isSubmitting ? "Salvando…" : "Salvar e criar 1º monitor"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
