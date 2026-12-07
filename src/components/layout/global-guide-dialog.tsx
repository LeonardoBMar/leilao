"use client";

import { useEffect, useSyncExternalStore } from "react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui";

import { GlossaryContent } from "./glossary-content";
import {
  getGuideDialogServerSnapshot,
  getGuideDialogSnapshot,
  setGuideDialogOpen,
  subscribeGuideDialog,
} from "./guide-dialog-store";
import { isEditableTarget } from "./keyboard";

/** Diálogo global "Guia rápido e atalhos", acessível pelo menu da conta, pelo ⌘K ou pela tecla `?`. */
export function GlobalGuideDialog() {
  const open = useSyncExternalStore(subscribeGuideDialog, getGuideDialogSnapshot, getGuideDialogServerSnapshot);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (isEditableTarget(event.target)) return;
      const isAltGr = event.getModifierState("AltGraph");
      if (!event.metaKey && ((!event.altKey && !event.ctrlKey) || isAltGr) && event.key === "?") {
        if (document.querySelector('[role="dialog"]')) return;
        event.preventDefault();
        setGuideDialogOpen(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <Dialog open={open} onOpenChange={setGuideDialogOpen}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Guia rápido e atalhos</DialogTitle>
          <DialogDescription>
            Conceitos financeiros e atalhos de teclado disponíveis em todas as telas do Leilão Tracker.
          </DialogDescription>
        </DialogHeader>
        <GlossaryContent searchable onNavigate={() => setGuideDialogOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
