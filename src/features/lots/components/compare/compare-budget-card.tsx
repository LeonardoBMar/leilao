"use client";

import { Button, Card, CurrencyInput } from "@/components/ui";
import type { Cents } from "@/domain/money";
import { formatBRL } from "@/lib/format";

export function CompareBudgetCard({
  budgetText,
  onBudgetTextChange,
  budgetCents,
  knownCapitalCount,
  fitsBudgetCount,
}: {
  budgetText: string;
  onBudgetTextChange: (next: string) => void;
  budgetCents: Cents | null;
  knownCapitalCount: number;
  fitsBudgetCount: number | null;
}) {
  return (
    <Card variant="summary" className="flex flex-wrap items-end justify-between gap-4 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <CurrencyInput
          label="Capital disponível (opcional)"
          placeholder="50.000,00"
          value={budgetText}
          onChange={(event) => onBudgetTextChange(event.target.value)}
          containerClassName="w-56"
          helperText="Destaca quais lotes cabem no orçamento no teto do limite."
        />
        {budgetText.trim().length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mb-6"
            onClick={() => onBudgetTextChange("")}
            aria-label="Limpar capital disponível"
          >
            Limpar
          </Button>
        ) : null}
      </div>
      {budgetCents !== null ? (
        <p className="text-body font-medium text-foreground tabular-nums">
          {knownCapitalCount === 0
            ? "Nenhum lote possui análise fixada com capital total calculado."
            : `${fitsBudgetCount ?? 0} de ${knownCapitalCount} ${
                knownCapitalCount === 1 ? "lote cabe" : "lotes cabem"
              } em ${formatBRL(budgetCents)}.`}
        </p>
      ) : null}
    </Card>
  );
}
