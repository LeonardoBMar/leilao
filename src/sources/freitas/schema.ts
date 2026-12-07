import { z } from "zod";

import type { DamageLevel } from "@/domain/listings/condition";

/** Valores do filtro "Condição" do site → classificação de dano. */
export const FREITAS_CONDITIONS = {
  sucatas: "salvage",
  "media monta": "medium",
  "pequena monta": "small",
} as const satisfies Record<string, DamageLevel>;
export type FreitasCondition = keyof typeof FREITAS_CONDITIONS;

/** Do mais grave para o menos: lote em dois filtros fica com o mais grave. */
export const FREITAS_CONDITION_ORDER = [
  "sucatas",
  "media monta",
  "pequena monta",
] as const satisfies readonly FreitasCondition[];

/** Cartão de um lote na lista do leilão. */
export const freitasCardSchema = z.object({
  lotNumber: z.number(),
  /** Número como o site mostra ("002"). */
  lotLabel: z.string(),
  date: z.string(),
  time: z.string(),
  /** "MARCA/MODELO, AA/AA, PLACA: X__-___N, COMBUSTÍVEL, COR", sem placa completa nem chassi. */
  description: z.string(),
  valueText: z.string(),
  /** "Maior lance", "Lance Inicial" ou "Lance Mínimo". */
  valueLabel: z.string(),
  origin: z.string(),
  statusText: z.string(),
  photo: z.string().nullable(),
});
export type FreitasCard = z.infer<typeof freitasCardSchema>;

/** O que só a página do lote traz (enquanto ele está aberto). */
export const freitasPageSchema = z.object({
  /** "I/BYD DOLPHIN MINI GS EV - 2024/2025". */
  title: z.string().nullable(),
  description: z.string().nullable(),
  /** Destaques ("IPVA 2026 PAGO", "CRLV DISPONÍVEL"). */
  tags: z.array(z.string()),
  /** Observação do lote ("SEM CHAVE / MOTOR DESMONTADO / …"). */
  notes: z.string().nullable(),
  commissionPercent: z.string().nullable(),
  operationalFee: z.string().nullable(),
  minimumBid: z.string().nullable(),
  /** "Abertura p/ lances": quando o lote passa a aceitar lances. */
  opensAt: z.string().nullable(),
  /** Endereço de visitação e retirada. */
  yardAddress: z.string().nullable(),
});
export type FreitasPage = z.infer<typeof freitasPageSchema>;

const damageLevelSchema = z.enum(["salvage", "medium", "small", "large"]);

/** Dado bruto guardado em `listings.raw`: cartão, filtros e página, sem nada de quem deu lance. */
export const freitasRawSchema = z.object({
  auctionId: z.string(),
  card: freitasCardSchema,
  damage: damageLevelSchema.nullable(),
  typeName: z.string().nullable(),
  yardId: z.number().nullable(),
  page: freitasPageSchema.nullable(),
});
export type FreitasRaw = z.infer<typeof freitasRawSchema>;

export function readFreitasRaw(raw: unknown): FreitasRaw | null {
  const parsed = freitasRawSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export const freitasTypeItemSchema = z.looseObject({
  subTipoId: z.number(),
  nome: z.string(),
});
