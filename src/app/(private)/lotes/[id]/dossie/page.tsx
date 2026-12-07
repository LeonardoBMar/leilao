import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { RelistHistoryBlock } from "@/components/listings/relist-history-block";
import { Skeleton } from "@/components/ui";
import { getAnalysis, listLotAnalyses } from "@/features/analyses/queries";
import { getLot } from "@/features/lots/queries";
import { lotIdSchema } from "@/features/lots/schemas";
import { getLotPostAuctionContext } from "@/features/post-auction/queries";
import { getLotMarketReference } from "@/features/research/queries";
import { getLotResultContext } from "@/features/results/queries";
import { formatDate } from "@/lib/format";

import { DossierAnalysisSection, type DossierMarket } from "./_components/dossier-analysis-section";
import { DossierDiligenceSection } from "./_components/dossier-diligence-section";
import { DossierHeader } from "./_components/dossier-header";
import { DossierOutcomeSection } from "./_components/dossier-outcome-section";

export const metadata: Metadata = { title: "Dossiê do lote · Leilão Tracker" };

export default function LotDossierPage({ params }: PageProps<"/lotes/[id]/dossie">) {
  return (
    <Suspense fallback={<DossierSkeleton />}>
      <LotDossierContent params={params} />
    </Suspense>
  );
}

function buildDossierMarket(
  analysis: Awaited<ReturnType<typeof getAnalysis>>,
  liveMarket: Awaited<ReturnType<typeof getLotMarketReference>>,
): DossierMarket | null {
  if (analysis?.status === "fixed" && analysis.marketSnapshot !== null) {
    return {
      scope: analysis.marketSnapshot.scope,
      salesCount: analysis.marketSnapshot.sales.length,
      band: analysis.marketSnapshot.band,
      note: `Vendas registradas na fixação em ${formatDate(analysis.marketSnapshot.computedAt)}.`,
    };
  }
  if (!liveMarket) return null;
  return {
    scope: liveMarket.scope,
    salesCount: liveMarket.sales.length,
    band: liveMarket.band,
    note: null,
  };
}

async function LotDossierContent({ params }: Pick<PageProps<"/lotes/[id]/dossie">, "params">) {
  const parsed = lotIdSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const lotId = parsed.data;

  const [lot, versions, liveMarket, resultContext, postAuction] = await Promise.all([
    getLot(lotId),
    listLotAnalyses(lotId),
    getLotMarketReference(lotId),
    getLotResultContext(lotId),
    getLotPostAuctionContext(lotId),
  ]);
  if (!lot) notFound();

  const targetVersion = versions.find((v) => v.status === "fixed") ?? versions[0] ?? null;
  const analysis = targetVersion ? await getAnalysis(targetVersion.id) : null;
  const dossierMarket = buildDossierMarket(analysis, liveMarket);

  return (
    <article className="mx-auto grid max-w-4xl gap-6 pb-8 print:max-w-none print:gap-4 print:pb-0">
      <DossierHeader lot={lot} generatedAt={new Date()} />
      <RelistHistoryBlock history={lot.relist} variant="detailed" headingAs="h2" className="dossier-card" />
      <DossierAnalysisSection analysis={analysis} market={dossierMarket} />
      <DossierDiligenceSection lot={lot} />
      <DossierOutcomeSection resultContext={resultContext} postAuction={postAuction} />
      <footer className="flex items-center justify-between text-caption text-muted">
        <span>Leilão Tracker — Dossiê de análise individual</span>
        <span className="tabular-nums">Lote {lot.lotNumber}</span>
      </footer>
    </article>
  );
}

function DossierSkeleton() {
  return (
    <div className="mx-auto grid max-w-4xl gap-6">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-44 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}
