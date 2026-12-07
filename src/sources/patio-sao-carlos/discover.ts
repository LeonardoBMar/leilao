import { err, ok, type Result } from "@/lib/result";

import { decodeHtmlEntities, extractNextFlightJson } from "../shared/extract";
import type { ParseError } from "../types";
import { type PatioListItem, patioLotListSchema } from "./schema";

export const PATIO_BASE_URL = "https://patioestadualsc.org";
export const PATIO_NAME = "Pátio Estadual São Carlos";

export const patioListingUrl = (externalId: string) => `${PATIO_BASE_URL}/lote/${externalId}/`;

/** Listas por categoria (`/lotes/?categoriaId=N&pagina=P`): 1 veículos, 2 motocicletas. Paginação começa em 1. */
export const patioListUrl = (category: number, page: number) =>
  `${PATIO_BASE_URL}/lotes/?categoriaId=${category}&pagina=${page}`;

/** Edital do lote: é onde o site informa o endereço real do pátio para visitação. */
export const patioEditalUrl = (externalId: string) =>
  `${PATIO_BASE_URL}/painel-api/v1/publico/edital?lote=${externalId}`;

/** Lista de lotes de uma categoria extraída do `initialLotes` embutido no HTML Next.js. */
export function parsePatioLotList(html: string): Result<{ items: PatioListItem[]; totalPages: number }, ParseError> {
  const raw = extractNextFlightJson(html, "initialLotes");
  if (raw === null) return err("missing_data");
  const parsed = patioLotListSchema.safeParse(raw);
  if (!parsed.success) return err("invalid_data");
  const { itens, porPagina, total } = parsed.data;
  const totalPages = Math.max(1, Math.ceil(total / porPagina));
  return ok({ items: itens, totalPages });
}

/** "Endereço Pátio: Estr. ..., 2840, ÁGUA FRIA, São Carlos, SÃO PAULO, 13575-675" do edital. */
export function parsePatioEditalAddress(html: string): string | null {
  const match = /Endere(?:ço|&ccedil;o) P(?:á|&aacute;)tio:\s*<\/strong>\s*([^<]+)</i.exec(html);
  const address = match?.[1] ? decodeHtmlEntities(match[1]).replace(/\s+/g, " ").trim() : "";
  return address === "" ? null : address;
}
