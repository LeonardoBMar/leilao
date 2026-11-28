"use client";

import { Printer } from "lucide-react";

import { Button } from "@/components/ui";

/** Aciona a impressão nativa do navegador (A4 / Salvar como PDF) na tela de dossiê (D-99). */
export function PrintDossierButton() {
  return (
    <Button type="button" onClick={() => window.print()}>
      <Printer aria-hidden="true" />
      Imprimir / Salvar PDF
    </Button>
  );
}
