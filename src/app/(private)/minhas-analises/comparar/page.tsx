import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { BreadcrumbLink, BreadcrumbPage, Breadcrumbs } from "@/components/layout/breadcrumbs";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui";
import { LotCompareSkeleton, LotCompareView } from "@/features/lots/components/lot-compare-view";

export const metadata: Metadata = { title: "Comparar lotes · Minhas análises · Leilão Tracker" };

export default function CompareLotsPage({ searchParams }: PageProps<"/minhas-analises/comparar">) {
  return (
    <div className="grid gap-6">
      <Breadcrumbs>
        <BreadcrumbLink href="/minhas-analises">Minhas análises</BreadcrumbLink>
        <BreadcrumbPage>Comparar lotes</BreadcrumbPage>
      </Breadcrumbs>

      <PageHeader
        title="Comparar lotes"
        description="Compare folga, preço provável, capital total exigido, ROI mensalizado, diligência e encerramento de 2 a 4 lotes lado a lado."
        actions={
          <ButtonLink href="/minhas-analises" variant="secondary">
            <ArrowLeft aria-hidden="true" />
            Voltar
          </ButtonLink>
        }
      />

      <Suspense fallback={<LotCompareSkeleton />}>
        <LotCompareView searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
