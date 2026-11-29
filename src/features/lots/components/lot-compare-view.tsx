import { Columns3 } from "lucide-react";

import { Alert, AlertDescription, ButtonLink, EmptyState, Skeleton } from "@/components/ui";
import { MAX_COMPARE_LOTS, MIN_COMPARE_LOTS } from "@/domain/lots/compare";
import type { SearchParams } from "@/lib/catalog-search";

import { getLotsForComparison } from "../queries";
import { parseCompareLotParams } from "../schemas";
import { LotCompareMatrix } from "./lot-compare-matrix";

/**
 * Comparador lado a lado de 2 a 4 lotes candidatos (D-103).
 * Lê `searchParams` e autentica a seleção do dono dentro de `<Suspense>`.
 */
export async function LotCompareView({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams;
  const { ids, ignoredCount } = parseCompareLotParams(raw);
  const { items, now } = await getLotsForComparison(ids);

  const missingCount = Math.max(0, ids.length - items.length) + ignoredCount;

  if (items.length < MIN_COMPARE_LOTS) {
    const single = items[0];
    return (
      <EmptyState
        icon={Columns3}
        title={single ? "Selecione mais um lote para comparar" : "Selecione entre 2 e 4 lotes para comparar"}
        description={
          single
            ? `Apenas o lote #${single.lotNumber} (${single.brand} ${single.model} ${single.modelYear}) está disponível. A matriz precisa de pelo menos ${MIN_COMPARE_LOTS} lotes seus.`
            : `Marque de ${MIN_COMPARE_LOTS} a ${MAX_COMPARE_LOTS} lotes em Minhas análises ou no painel Dia de Pregão para comparar margem, capital exigido, ROI e diligência lado a lado.`
        }
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <ButtonLink href="/minhas-analises">Escolher lotes em Minhas análises</ButtonLink>
            {single ? (
              <ButtonLink href={`/lotes/${single.id}`} variant="secondary">
                Abrir ficha de #{single.lotNumber}
              </ButtonLink>
            ) : null}
          </div>
        }
      />
    );
  }

  return (
    <div className="grid gap-4">
      {missingCount > 0 ? (
        <Alert variant="info">
          <AlertDescription>
            {missingCount === 1
              ? "1 lote da URL foi ignorado por ser inválido, repetido além do limite ou não estar disponível."
              : `${missingCount} lotes da URL foram ignorados por serem inválidos, excederem o limite de ${MAX_COMPARE_LOTS} ou não estarem disponíveis.`}
          </AlertDescription>
        </Alert>
      ) : null}
      <LotCompareMatrix items={items} initialNowIso={now.toISOString()} />
    </div>
  );
}

export function LotCompareSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden="true">
      <Skeleton className="h-24 rounded-lg" />
      <Skeleton className="h-120 rounded-lg" />
    </div>
  );
}
