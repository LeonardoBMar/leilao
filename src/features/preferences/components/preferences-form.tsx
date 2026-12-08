"use client";

import { RotateCcw } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";

import {
  Alert,
  AlertDescription,
  Button,
  CurrencyInput,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  RadioGroup,
  RadioItem,
  Section,
  SectionHeader,
  SectionTitle,
} from "@/components/ui";
import { DEFAULT_BUYER_PROFILE, DEFAULT_COSTS, SALE_DISCOUNT_BPS } from "@/domain/finance/defaults";
import { DEFAULT_REGION } from "@/domain/listings/region";
import type { Bps, Cents } from "@/domain/money";
import { type ActionState, fieldError, fieldValue, idleState } from "@/lib/action-state";
import { formatBps, formatBRL, formatMoneyInput } from "@/lib/format";

import { resetUserPreferencesAction, saveUserPreferencesAction } from "../actions";
import type { UserPreferences } from "../types";
import { MunicipalityPicker } from "./municipality-picker";

function formatPercentInput(value: Bps | null): string {
  if (value === null) return "";
  return (value / 100).toString().replace(".", ",");
}

const TOW_FIELDS = [
  { name: "towBase", label: "Guincho — saída fixa", costKey: "towBase", prefix: "" },
  {
    name: "towPerKm",
    label: "Guincho — valor por km",
    costKey: "towPerKm",
    prefix: "Por km de estrada (linha reta × 1,3). ",
  },
  {
    name: "towUnknownDistance",
    label: "Guincho — sem local definido",
    costKey: "towUnknownDistance",
    prefix: "Quando o pátio não tem cidade. ",
  },
] as const;

const SALE_DISCOUNT_FIELDS = [
  { name: "saleDiscountNoneBps", label: "Sem monta", key: "none" },
  { name: "saleDiscountSmallBps", label: "Pequena monta", key: "small" },
  { name: "saleDiscountMediumBps", label: "Média monta", key: "medium" },
  { name: "saleDiscountLargeBps", label: "Grande monta", key: "large" },
] as const;

function resolveActiveAlert(
  lastAction: "save" | "reset" | null,
  saveState: ActionState,
  resetState: ActionState,
): ActionState | null {
  if (lastAction === "reset") return resetState.status !== "idle" ? resetState : null;
  if (lastAction === "save") return saveState.status !== "idle" ? saveState : null;
  return null;
}

function currencyDefault(state: ActionState, field: string, value: Cents | null): string {
  return fieldValue(state, field) ?? (value !== null ? formatMoneyInput(value) : "");
}

type PreferencesFormProps = {
  preferences: UserPreferences;
};

export function PreferencesForm({ preferences }: PreferencesFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [saveState, saveAction, savePending] = useActionState(saveUserPreferencesAction, idleState);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetState, resetAction, resetPending] = useActionState(async (prev: typeof idleState) => {
    const result = await resetUserPreferencesAction(prev);
    setConfirmResetOpen(false);
    return result;
  }, idleState);
  const [lastAction, setLastAction] = useState<"save" | "reset" | null>(null);

  useEffect(() => {
    if (lastAction !== "save" || saveState.status !== "error" || !saveState.fieldErrors) return;
    const firstInvalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    firstInvalid?.focus();
    firstInvalid?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [lastAction, saveState]);

  const { raw } = preferences;
  const activeAlert = resolveActiveAlert(lastAction, saveState, resetState);
  const fieldErrorCount =
    activeAlert?.status === "error" && activeAlert.fieldErrors ? Object.keys(activeAlert.fieldErrors).length : 0;
  const formResetKey = raw.updatedAt?.toISOString() ?? "default";

  return (
    <div className="grid gap-8">
      {activeAlert?.status === "success" && activeAlert.message ? (
        <Alert variant="success">
          <AlertDescription>{activeAlert.message}</AlertDescription>
        </Alert>
      ) : null}

      {activeAlert?.status === "error" ? (
        <Alert variant="error">
          <AlertDescription>
            {fieldErrorCount > 0
              ? `Revise ${fieldErrorCount === 1 ? "o campo destacado" : `os ${fieldErrorCount} campos destacados`} antes de salvar.`
              : activeAlert.message}
          </AlertDescription>
        </Alert>
      ) : null}

      <form
        ref={formRef}
        key={formResetKey}
        action={saveAction}
        onSubmit={() => setLastAction("save")}
        className="grid gap-8"
      >
        <Section>
          <SectionHeader>
            <SectionTitle>Região base</SectionTitle>
          </SectionHeader>
          <p className="text-body text-muted">
            Usada para calcular distâncias até os pátios, o resumo “Na sua região” e o guincho estimado nos rascunhos.
            Não altera o coletor global.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <MunicipalityPicker
              initialIbgeCode={raw.municipalityIbgeCode}
              initialLabel={raw.municipalityLabel}
              error={fieldError(saveState, "municipalityIbgeCode")}
            />
            <Input
              name="radiusKm"
              label="Raio da região"
              suffix="km"
              inputMode="numeric"
              className="tabular-nums"
              placeholder={String(DEFAULT_REGION.radiusKm)}
              defaultValue={fieldValue(saveState, "radiusKm") ?? (raw.radiusKm !== null ? String(raw.radiusKm) : "")}
              error={fieldError(saveState, "radiusKm")}
              helperText={`Entre 10 e 5.000 km. Padrão do sistema: ${DEFAULT_REGION.radiusKm} km.`}
            />
          </div>
        </Section>

        <Section className="border-t border-border pt-6">
          <SectionHeader>
            <SectionTitle>Premissas padrão da calculadora</SectionTitle>
          </SectionHeader>
          <p className="text-body text-muted">
            Campos em branco mantêm o padrão pessimista do sistema. Quando o anúncio informa taxa própria (despachante
            ou remoção), o valor do anúncio continua tendo precedência.
          </p>

          <div className="grid gap-6">
            <div className="grid gap-3">
              <div>
                <h3 className="text-label font-semibold text-foreground">Perfil operacional</h3>
                <p className="text-caption text-muted">
                  Define a margem desejada padrão dos novos rascunhos e estimativas quando você não informa uma margem
                  própria abaixo.
                </p>
              </div>
              <RadioGroup
                name="buyerProfile"
                defaultValue={fieldValue(saveState, "buyerProfile") ?? raw.buyerProfile ?? DEFAULT_BUYER_PROFILE}
                aria-label="Perfil operacional"
                className="grid gap-3 md:grid-cols-3"
              >
                <RadioItem
                  value="reseller"
                  label="Revendedor / Lojista"
                  description="Margem padrão de 15% com foco em compra, preparo e giro de estoque."
                />
                <RadioItem
                  value="advisor"
                  label="Assessor de arremate"
                  description="Margem padrão de 10% para estudos e compra assistida de clientes."
                />
                <RadioItem
                  value="personal"
                  label="Uso próprio"
                  description="Margem padrão de 0% (mantém apenas reserva de risco e desconto sobre a FIPE)."
                />
              </RadioGroup>
              {fieldError(saveState, "buyerProfile") ? (
                <p className="text-caption text-error" role="alert">
                  {fieldError(saveState, "buyerProfile")}
                </p>
              ) : null}
            </div>

            <div className="grid gap-3 border-t border-border pt-5">
              <div>
                <h3 className="text-label font-semibold text-foreground">Margem, reserva e documentação</h3>
                <p className="text-caption text-muted">
                  Percentuais aplicados sobre o valor de venda estimado e custo fixo de despachante/transferência.
                </p>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <Input
                  name="desiredMarginRateBps"
                  label="Margem desejada"
                  suffix="%"
                  inputMode="decimal"
                  className="tabular-nums"
                  placeholder={formatPercentInput(DEFAULT_COSTS.desiredMarginRate)}
                  defaultValue={
                    fieldValue(saveState, "desiredMarginRateBps") ?? formatPercentInput(raw.desiredMarginRateBps)
                  }
                  error={fieldError(saveState, "desiredMarginRateBps")}
                  helperText={`Sobre o valor de venda. Padrão: ${formatBps(DEFAULT_COSTS.desiredMarginRate)}.`}
                />
                <Input
                  name="riskReserveRateBps"
                  label="Reserva de risco"
                  suffix="%"
                  inputMode="decimal"
                  className="tabular-nums"
                  placeholder={formatPercentInput(DEFAULT_COSTS.riskReserveRate)}
                  defaultValue={
                    fieldValue(saveState, "riskReserveRateBps") ?? formatPercentInput(raw.riskReserveRateBps)
                  }
                  error={fieldError(saveState, "riskReserveRateBps")}
                  helperText={`Sobre o valor de venda. Padrão: ${formatBps(DEFAULT_COSTS.riskReserveRate)}.`}
                />
                <CurrencyInput
                  name="documentationCost"
                  label="Documentação padrão"
                  placeholder={formatMoneyInput(DEFAULT_COSTS.documentation)}
                  defaultValue={currencyDefault(saveState, "documentationCost", raw.documentationCost)}
                  error={fieldError(saveState, "documentationCost")}
                  helperText={`Padrão: ${formatBRL(DEFAULT_COSTS.documentation)}.`}
                />
              </div>
            </div>

            <div className="grid gap-3 border-t border-border pt-5">
              <div>
                <h3 className="text-label font-semibold text-foreground">Guincho e transporte</h3>
                <p className="text-caption text-muted">
                  Cálculo automático da remoção quando o anúncio não informa taxa própria.
                </p>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                {TOW_FIELDS.map((field) => (
                  <CurrencyInput
                    key={field.name}
                    name={field.name}
                    label={field.label}
                    placeholder={formatMoneyInput(DEFAULT_COSTS[field.costKey])}
                    defaultValue={currencyDefault(saveState, field.name, raw[field.costKey])}
                    error={fieldError(saveState, field.name)}
                    helperText={`${field.prefix}Padrão: ${formatBRL(DEFAULT_COSTS[field.costKey])}.`}
                  />
                ))}
              </div>
            </div>

            <div className="grid gap-3 border-t border-border pt-5">
              <div>
                <h3 className="text-label font-semibold text-foreground">Desconto sobre a FIPE por monta</h3>
                <p className="text-caption text-muted">
                  Redução aplicada à tabela FIPE para estimar o valor de venda conforme a monta declarada.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {SALE_DISCOUNT_FIELDS.map((field) => (
                  <Input
                    key={field.name}
                    name={field.name}
                    label={field.label}
                    suffix="%"
                    inputMode="decimal"
                    className="tabular-nums"
                    placeholder={formatPercentInput(SALE_DISCOUNT_BPS[field.key])}
                    defaultValue={fieldValue(saveState, field.name) ?? formatPercentInput(raw[field.name])}
                    error={fieldError(saveState, field.name)}
                    helperText={`Padrão: ${formatBps(SALE_DISCOUNT_BPS[field.key])}.`}
                  />
                ))}
              </div>
            </div>
          </div>
        </Section>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              disabled={!preferences.hasOverrides || savePending || resetPending}
              onClick={() => setConfirmResetOpen(true)}
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              Restaurar padrões
            </Button>
            {!preferences.hasOverrides ? (
              <span className="text-caption text-muted">Usando os padrões do sistema</span>
            ) : null}
          </div>
          <Button type="submit" loading={savePending} loadingLabel="Salvando…" disabled={resetPending}>
            Salvar preferências
          </Button>
        </div>
      </form>

      <ResetPreferencesDialog
        open={confirmResetOpen}
        onOpenChange={setConfirmResetOpen}
        resetAction={resetAction}
        resetPending={resetPending}
        onSubmit={() => setLastAction("reset")}
      />
    </div>
  );
}

function ResetPreferencesDialog({
  open,
  onOpenChange,
  resetAction,
  resetPending,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resetAction: (payload: FormData) => void;
  resetPending: boolean;
  onSubmit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Restaurar padrões do sistema?</DialogTitle>
          <DialogDescription>
            Sua região base voltará para {DEFAULT_REGION.label} ({DEFAULT_REGION.radiusKm} km) e todas as premissas
            personalizadas serão removidas. Análises já fixadas não serão alteradas.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <form action={resetAction} onSubmit={onSubmit} className="w-full sm:w-auto">
            <Button
              type="submit"
              variant="destructive"
              loading={resetPending}
              loadingLabel="Restaurando…"
              className="w-full sm:w-auto"
            >
              Restaurar padrões
            </Button>
          </form>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
