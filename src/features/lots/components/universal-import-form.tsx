"use client";

import { ArrowRight, Download, Sparkles } from "lucide-react";
import { useActionState, useState } from "react";

import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CurrencyInput,
  Input,
  Money,
  Section,
  SectionHeader,
  SectionTitle,
  SelectField,
  Textarea,
  toast,
} from "@/components/ui";
import { DAMAGE_LEVELS } from "@/domain/listings/condition";
import { type ActionState, fieldError, fieldValue, idleState } from "@/lib/action-state";
import { toMonthInput } from "@/lib/dates";
import { formatBps, formatCompactBRL, formatMoneyInput } from "@/lib/format";

import { confirmImportAction, previewImportAction } from "../import-actions";
import type { ImportPreviewResult } from "../types";

const DAMAGE_OPTIONS = [
  { value: "", label: "Não informada / sem sinistro" },
  { value: "small", label: "Pequena monta" },
  { value: "medium", label: "Média monta" },
  { value: "large", label: "Grande monta" },
  { value: "salvage", label: "Sucata" },
];

const CONFIDENCE_LABELS = {
  high: { label: "Extração completa", variant: "success" as const },
  medium: { label: "Extração parcial — revise", variant: "warning" as const },
  low: { label: "Poucos dados — complete manualmente", variant: "outline" as const },
};

const initialPreviewState: ActionState<ImportPreviewResult> = { status: "idle" };

/** Fluxo em 2 passos do Importador Universal de Lotes (D-98). */
export function UniversalImportForm() {
  const [previewSeq, setPreviewSeq] = useState(0);
  const [previewState, previewAction, previewPending] = useActionState(
    async (prev: ActionState<ImportPreviewResult>, formData: FormData) => {
      const next = await previewImportAction(prev, formData);
      if (next.status === "success") {
        setPreviewSeq((seq) => seq + 1);
        if (next.message) toast.success(next.message);
      }
      return next;
    },
    initialPreviewState,
  );

  const preview = previewState.status === "success" ? (previewState.data ?? null) : null;

  return (
    <div className="grid gap-8">
      <Section className="grid gap-4">
        <SectionHeader>
          <div className="grid gap-1">
            <SectionTitle>1. Cole o link ou o texto do lote</SectionTitle>
            <p className="text-body text-muted">
              Funciona com Copart, Sodré Santoro, Freitas, Milan, Loop, VIP Leilões, Palácio dos Leilões ou qualquer
              outro leiloeiro. Se o site bloquear leitura automática, basta dar <kbd>Ctrl+A</kbd> → <kbd>Ctrl+C</kbd> na
              página do lote e colar abaixo.
            </p>
          </div>
        </SectionHeader>

        <form action={previewAction} noValidate className="grid gap-4 rounded-lg border border-border bg-surface p-5">
          {previewState.status === "error" && !previewState.fieldErrors ? (
            <Alert variant="warning">
              <AlertDescription>{previewState.message}</AlertDescription>
            </Alert>
          ) : null}

          <Input
            name="url"
            label="URL da página do lote (opcional)"
            type="url"
            placeholder="https://www.copart.com.br/lot/..."
            defaultValue={fieldValue(previewState, "url") ?? ""}
            error={fieldError(previewState, "url")}
          />

          <Textarea
            name="rawText"
            label="Texto ou HTML copiado da página (opcional se a URL responder)"
            placeholder="Cole aqui o texto da página do lote (Ctrl+A → Ctrl+C no site do leiloeiro). Placa completa, chassi e Renavam são removidos automaticamente."
            rows={6}
            defaultValue={fieldValue(previewState, "rawText") ?? ""}
            error={fieldError(previewState, "rawText")}
          />

          <div className="flex justify-end">
            <Button type="submit" loading={previewPending} loadingLabel="Analisando lote…">
              <Sparkles aria-hidden="true" className="size-4" />
              Analisar e preencher
            </Button>
          </div>
        </form>
      </Section>

      {preview ? <ConfirmImportStep key={previewSeq} preview={preview} /> : null}
    </div>
  );
}

function ConfirmImportStep({ preview }: { preview: ImportPreviewResult }) {
  const { parsed, fipe, market } = preview;
  const [damageLevel, setDamageLevel] = useState<string>(parsed.damageLevel ?? "");
  const [confirmState, confirmAction, confirmPending] = useActionState(confirmImportAction, idleState);
  const badge = CONFIDENCE_LABELS[parsed.confidence];
  const defaults = buildImportDefaults(preview);
  const defaultVal = (field: keyof typeof defaults) => fieldValue(confirmState, field) ?? defaults[field];

  return (
    <Section className="grid gap-5 border-t border-border pt-7">
      <SectionHeader>
        <div className="flex flex-wrap items-center gap-2.5">
          <SectionTitle>2. Confira os dados e abra o rascunho</SectionTitle>
          <Badge variant={badge.variant}>{badge.label}</Badge>
          <Badge variant="outline">{parsed.auctioneer}</Badge>
        </div>
      </SectionHeader>

      <ImportReferenceCards fipe={fipe} market={market} />

      <form action={confirmAction} noValidate className="grid gap-5 rounded-lg border border-border bg-surface p-5">
        {confirmState.status === "error" && !confirmState.fieldErrors ? (
          <Alert variant="error">
            <AlertDescription>{confirmState.message}</AlertDescription>
          </Alert>
        ) : null}

        <input type="hidden" name="isMotorcycle" value={parsed.isMotorcycle ? "true" : "false"} />
        <input type="hidden" name="fuel" value={parsed.fuel ?? ""} />
        <input type="hidden" name="startsAtIso" value={parsed.startsAtIso ?? ""} />
        <input type="hidden" name="fipeRefMonth" value={fipe ? toMonthInput(fipe.refMonth) : ""} />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Input
            name="auctioneer"
            label="Leiloeiro"
            required
            defaultValue={defaultVal("auctioneer")}
            error={fieldError(confirmState, "auctioneer")}
          />
          <Input
            name="auctionName"
            label="Nome do leilão"
            required
            defaultValue={defaultVal("auctionName")}
            error={fieldError(confirmState, "auctionName")}
          />
          <Input
            name="lotNumber"
            label="Número do lote"
            required
            defaultValue={defaultVal("lotNumber")}
            error={fieldError(confirmState, "lotNumber")}
          />
          <Input
            name="brand"
            label="Marca"
            required
            defaultValue={defaultVal("brand")}
            error={fieldError(confirmState, "brand")}
          />
          <Input
            name="model"
            label="Modelo"
            required
            defaultValue={defaultVal("model")}
            error={fieldError(confirmState, "model")}
          />
          <Input
            name="vehicleVersion"
            label="Versão"
            defaultValue={defaultVal("vehicleVersion")}
            error={fieldError(confirmState, "vehicleVersion")}
          />
          <Input
            name="manufactureYear"
            label="Ano fabricação"
            type="number"
            className="tabular-nums"
            defaultValue={defaultVal("manufactureYear")}
            error={fieldError(confirmState, "manufactureYear")}
          />
          <Input
            name="modelYear"
            label="Ano modelo"
            type="number"
            required
            className="tabular-nums"
            defaultValue={defaultVal("modelYear")}
            error={fieldError(confirmState, "modelYear")}
          />
          <Input
            name="mileageKm"
            label="Quilometragem (km)"
            type="number"
            className="tabular-nums"
            defaultValue={defaultVal("mileageKm")}
            error={fieldError(confirmState, "mileageKm")}
          />
          <SelectField
            name="damageLevel"
            label="Condição / monta"
            options={DAMAGE_OPTIONS}
            value={damageLevel}
            onValueChange={(next) => {
              if (next === "" || DAMAGE_LEVELS.some((level) => level === next)) setDamageLevel(next);
            }}
            error={fieldError(confirmState, "damageLevel")}
          />
          <CurrencyInput
            name="currentBid"
            label="Lance atual"
            defaultValue={defaultVal("currentBid")}
            error={fieldError(confirmState, "currentBid")}
          />
          <CurrencyInput
            name="fipeValue"
            label="Valor FIPE"
            defaultValue={defaultVal("fipeValue")}
            error={fieldError(confirmState, "fipeValue")}
          />
          <Input
            name="commissionRateBps"
            label="Comissão (%)"
            placeholder="5"
            className="tabular-nums"
            defaultValue={defaultVal("commissionRateBps")}
            error={fieldError(confirmState, "commissionRateBps")}
          />
          <CurrencyInput
            name="otherFees"
            label="Taxa administrativa / pátio"
            defaultValue={defaultVal("otherFees")}
            error={fieldError(confirmState, "otherFees")}
          />
          <Input
            name="city"
            label="Cidade do pátio"
            defaultValue={defaultVal("city")}
            error={fieldError(confirmState, "city")}
          />
          <Input
            name="state"
            label="UF"
            maxLength={2}
            className="uppercase"
            defaultValue={defaultVal("state")}
            error={fieldError(confirmState, "state")}
          />
          <Input
            name="lotUrl"
            label="Link do lote"
            type="url"
            defaultValue={defaultVal("lotUrl")}
            error={fieldError(confirmState, "lotUrl")}
          />
        </div>

        <Textarea
          name="notes"
          label="Observações (placa, chassi e Renavam já removidos)"
          rows={3}
          defaultValue={defaultVal("notes")}
          error={fieldError(confirmState, "notes")}
        />

        <div className="flex justify-end">
          <Button type="submit" loading={confirmPending} loadingLabel="Criando lote e rascunho…">
            <Download aria-hidden="true" className="size-4" />
            Criar lote e abrir rascunho
            <ArrowRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </form>
    </Section>
  );
}

function marketSummary(market: ImportPreviewResult["market"]) {
  if (market?.kind === "comparables") {
    return {
      range: `${formatCompactBRL(market.low)} a ${formatCompactBRL(market.high)}`,
      detail: `Mediana ${formatCompactBRL(market.median)} em ${market.n} vendas comparáveis`,
    };
  }
  if (market?.kind === "market_ratio") {
    return {
      range: `${formatCompactBRL(market.low)} a ${formatCompactBRL(market.high)}`,
      detail: `Mediana ${formatCompactBRL(market.median)} pela proporção da categoria (${market.n} vendas)`,
    };
  }
  return {
    range: "Sem base suficiente",
    detail: "O rascunho nascerá com suas premissas padrão.",
  };
}

function ImportReferenceCards({
  fipe,
  market,
}: {
  fipe: ImportPreviewResult["fipe"];
  market: ImportPreviewResult["market"];
}) {
  const summary = marketSummary(market);
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Card variant="metric" className="grid gap-1 p-4">
        <p className="text-caption text-muted">Tabela FIPE casada no banco</p>
        <p className="text-heading-3 font-semibold text-foreground tabular-nums">
          {fipe ? <Money value={fipe.value} /> : "Não encontrada automaticamente"}
        </p>
        <p className="text-caption text-muted">
          {fipe
            ? `${fipe.label} (${fipe.origin === "fipe_version" ? "versão exata" : "família aproximada"})`
            : "Você pode preencher a FIPE manualmente abaixo ou no rascunho."}
        </p>
      </Card>

      <Card variant="metric" className="grid gap-1 p-4">
        <p className="text-caption text-muted">Faixa histórica no Mercado</p>
        <p className="text-heading-3 font-semibold text-foreground tabular-nums">{summary.range}</p>
        <p className="text-caption text-muted tabular-nums">{summary.detail}</p>
      </Card>
    </div>
  );
}

function buildImportDefaults({ parsed, suggestedLotNumber, fipe }: ImportPreviewResult) {
  return {
    auctioneer: parsed.auctioneer,
    auctionName: parsed.auctionName ?? `${parsed.auctioneer} (importado)`,
    lotNumber: suggestedLotNumber,
    brand: parsed.brand ?? "",
    model: parsed.model ?? "",
    vehicleVersion: parsed.vehicleVersion ?? "",
    manufactureYear: parsed.manufactureYear?.toString() ?? "",
    modelYear: parsed.modelYear?.toString() ?? "",
    mileageKm: parsed.mileageKm?.toString() ?? "",
    currentBid: parsed.currentBidCents !== null ? formatMoneyInput(parsed.currentBidCents) : "",
    fipeValue: fipe ? formatMoneyInput(fipe.value) : "",
    commissionRateBps: parsed.commissionRateBps !== null ? formatBps(parsed.commissionRateBps).replace("%", "") : "5",
    otherFees: parsed.otherFeesCents !== null ? formatMoneyInput(parsed.otherFeesCents) : "",
    city: parsed.city ?? "",
    state: parsed.state ?? "",
    lotUrl: parsed.lotUrl ?? "",
    notes: parsed.notes ?? "",
  };
}
