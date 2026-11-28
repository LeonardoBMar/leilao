"use client";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui";
import { useActionToast } from "@/components/ui/use-action-toast";
import { cn } from "@/lib/utils";

import { refreshLotBidAction } from "../actions";

/** Botão "Atualizar agora" para consultar o lance do anúncio ligado na fonte sob demanda (D-100). */
export function RefreshLotBidButton({
  lotId,
  size = "sm",
  label = "Atualizar agora",
  className,
}: {
  lotId: string;
  size?: "sm" | "md";
  label?: string;
  className?: string;
}) {
  const { isPending, run } = useActionToast();

  return (
    <Button
      type="button"
      variant="secondary"
      size={size}
      disabled={isPending}
      onClick={() => run(() => refreshLotBidAction(lotId))}
      className={className}
    >
      <RefreshCw aria-hidden="true" className={cn("size-3.5", isPending && "animate-spin")} />
      {isPending ? "Consultando…" : label}
    </Button>
  );
}
