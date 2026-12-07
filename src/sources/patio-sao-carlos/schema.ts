import { z } from "zod";

/**
 * Schemas dos dados publicados nos chunks RSC (`self.__next_f`) do novo site Next.js do Pátio Estadual São Carlos.
 * Apenas os campos usados entram na validação; `metadados` (placa, chassi, Renavam) e dados de licitantes ficam de fora.
 */
export const patioListItemSchema = z.looseObject({
  id: z.coerce.string(),
  status: z.string(),
  fechamentoIso: z.string().nullish().catch(null),
});
export type PatioListItem = z.infer<typeof patioListItemSchema>;

export const patioLotListSchema = z.looseObject({
  itens: z.array(patioListItemSchema),
  pagina: z.coerce.number().int().positive(),
  porPagina: z.coerce.number().int().positive(),
  total: z.coerce.number().int().nonnegative(),
});
export type PatioLotList = z.infer<typeof patioLotListSchema>;

export const patioImageSchema = z.looseObject({
  src: z.string(),
  alt: z.string().nullish().catch(null),
});

export const patioLotSchema = z.looseObject({
  id: z.coerce.string(),
  titulo: z.string(),
  auctionId: z.coerce.string(),
  numero: z.coerce.number().int().nullish().catch(null),
  categoria: z.string().nullish().catch(null),
  status: z.string(),
  lanceAtualCentavos: z.coerce.number().int().nullish().catch(null),
  lanceInicialCentavos: z.coerce.number().int().nullish().catch(null),
  valorFipeCentavos: z.coerce.number().int().nullish().catch(null),
  qtdLances: z.coerce.number().int().nonnegative().catch(0),
  aberturaIso: z.string().nullish().catch(null),
  fechamentoIso: z.string().nullish().catch(null),
  descricao: z.string().nullish().catch(null),
  condicoesVenda: z.string().nullish().catch(null),
  imagens: z.array(patioImageSchema).catch([]),
});
export type PatioLot = z.infer<typeof patioLotSchema>;

export const patioAuctionSchema = z.looseObject({
  id: z.coerce.string(),
  titulo: z.string().nullish().catch(null),
  comitente: z.string().nullish().catch(null),
  aberturaIso: z.string().nullish().catch(null),
  fechamentoIso: z.string().nullish().catch(null),
  taxaAdministrativa: z.union([z.string(), z.number()]).nullish().catch(null),
  outrosCustos: z.union([z.string(), z.number()]).nullish().catch(null),
});
export type PatioAuction = z.infer<typeof patioAuctionSchema>;

export type SanitizedPatioLot = {
  id: string;
  titulo: string;
  auctionId: string;
  numero: number | null;
  categoria: string | null;
  status: string;
  lanceAtualCentavos: number | null;
  lanceInicialCentavos: number | null;
  valorFipeCentavos: number | null;
  qtdLances: number;
  aberturaIso: string | null;
  fechamentoIso: string | null;
};

export type SanitizedPatioAuction = {
  id: string;
  titulo: string | null;
  comitente: string | null;
  aberturaIso: string | null;
  fechamentoIso: string | null;
  taxaAdministrativa: string | null;
  outrosCustos: string | null;
};

/** Dado bruto guardado em `listings.raw` (sem `metadados` de placa/chassi/Renavam e sem quem deu lance). */
export type PatioRaw = {
  info: Record<string, string>;
  notes: string[];
  description: string | null;
  lote: SanitizedPatioLot;
  leilao: SanitizedPatioAuction | null;
  yardAddress: string | null;
};

export function sanitizeLot(lote: PatioLot): SanitizedPatioLot {
  return {
    id: lote.id,
    titulo: lote.titulo,
    auctionId: lote.auctionId,
    numero: lote.numero ?? null,
    categoria: lote.categoria ?? null,
    status: lote.status,
    lanceAtualCentavos: lote.lanceAtualCentavos ?? null,
    lanceInicialCentavos: lote.lanceInicialCentavos ?? null,
    valorFipeCentavos: lote.valorFipeCentavos ?? null,
    qtdLances: lote.qtdLances,
    aberturaIso: lote.aberturaIso ?? null,
    fechamentoIso: lote.fechamentoIso ?? null,
  };
}

export function sanitizeAuction(leilao: PatioAuction): SanitizedPatioAuction {
  return {
    id: leilao.id,
    titulo: leilao.titulo ?? null,
    comitente: leilao.comitente ?? null,
    aberturaIso: leilao.aberturaIso ?? null,
    fechamentoIso: leilao.fechamentoIso ?? null,
    taxaAdministrativa: leilao.taxaAdministrativa == null ? null : String(leilao.taxaAdministrativa),
    outrosCustos: leilao.outrosCustos == null ? null : String(leilao.outrosCustos),
  };
}

const stringMapSchema = z
  .record(z.string(), z.unknown())
  .transform((record) =>
    Object.fromEntries(
      Object.entries(record).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : [])),
    ),
  );

const stringListSchema = z
  .array(z.unknown())
  .transform((items) => items.filter((item): item is string => typeof item === "string"));

export const patioRawSchema = z
  .object({
    info: stringMapSchema,
    notes: stringListSchema,
    description: z.unknown().transform((value) => (typeof value === "string" ? value : null)),
    lote: patioLotSchema.transform(sanitizeLot),
    leilao: patioAuctionSchema.transform(sanitizeAuction).nullable().catch(null),
    yardAddress: z.unknown().transform((value) => (typeof value === "string" ? value : null)),
  })
  .transform((data): PatioRaw => data);

export function readPatioRaw(raw: unknown): PatioRaw | null {
  const parsed = patioRawSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Formato legado (`atualizar_leiloes.php`), mantido só para `detailsFromRaw` reler `raw` histórico no `db:reparse`. */
const legacyDateParts = z.object({
  dia: z.string(),
  mes: z.string(),
  ano: z.string(),
  hora: z.string(),
  min: z.string(),
  seg: z.string(),
});

export const patioLegacyLiveLotSchema = z.looseObject({
  box_id: z.coerce.string(),
  situacao: z.coerce.number().int(),
  cronometro: z.object({ data: z.object({ fim: legacyDateParts }) }),
});
export type PatioLegacyDateParts = z.infer<typeof legacyDateParts>;

export const patioLegacyRawSchema = z.object({
  info: stringMapSchema,
  notes: stringListSchema,
  description: z.unknown().transform((value) => (typeof value === "string" ? value : null)),
  live: patioLegacyLiveLotSchema,
});
