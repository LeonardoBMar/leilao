import { Skeleton } from "@/components/ui";

export default function LotDossierLoading() {
  return (
    <div className="mx-auto grid max-w-4xl gap-6">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-44 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}
