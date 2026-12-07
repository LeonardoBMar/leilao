import { z } from "zod";

/**
 * Respostas da API de ofertas do Superbid (`offer-query.superbid.net/offers/`), a mesma que a tela do site usa
 * (docs/PLANO-COLETA.md §2.11). Os objetos trazem muito mais campos do que estes; só o que o adaptador lê é validado,
 * e o resto não é guardado.
 */

/** Oferta na descoberta, pedida com `fieldList=id;endDateTime;manager` (~60 KB por página de 500). */
export const superbidListedOfferSchema = z.looseObject({
  id: z.number().int().positive(),
  /** Fim do lote em milissegundos desde a época. */
  endDateTime: z.number().nullish(),
  /** Quem opera o leilão; o da equipe técnica do site publica leilões de teste. */
  manager: z.looseObject({ id: z.number() }).nullish(),
});

export const superbidListSchema = z.looseObject({
  total: z.number().int().nonnegative(),
  offers: z.array(z.unknown()),
});

const reais = z.number().nonnegative();
const text = z.string().nullish();

/**
 * Oferta completa. `winnerBid` traz o id e o login (mascarado) de quem está vencendo: só a presença é lida. O
 * vendedor traz telefones: só o nome fantasia da empresa é lido.
 */
export const superbidOfferSchema = z.looseObject({
  id: z.number().int().positive(),
  lotNumber: z.number().nullish(),
  totalBids: z.number().int().nonnegative().nullish(),
  endDateTime: z.number().nullish(),
  price: reais.nullish(),
  offerStatus: z.looseObject({ statusCode: z.number().int(), removed: z.boolean().nullish() }),
  offerDetail: z.looseObject({ initialBidValue: reais.nullish() }).nullish(),
  winnerBid: z.record(z.string(), z.unknown()).nullish(),
  store: z.looseObject({ name: text }).nullish(),
  seller: z.looseObject({ company: z.array(z.looseObject({ fantasyName: text })).nullish() }).nullish(),
  manager: z.looseObject({ id: z.number() }).nullish(),
  auction: z.looseObject({
    id: z.number(),
    desc: text,
    /** "2026-10-09 16:54:00", no fuso pedido (`timeZoneId=America/Sao_Paulo`). */
    beginDate: text,
    endDate: text,
  }),
  product: z.looseObject({
    shortDesc: z.string(),
    /** Descrição em HTML, no formato de cada leiloeiro. */
    detailedDescription: text,
    brand: z.looseObject({ description: text }).nullish(),
    model: z.looseObject({ description: text }).nullish(),
    subCategory: z
      .looseObject({
        id: z.number(),
        description: text,
        category: z.looseObject({ id: z.number() }).nullish(),
      })
      .nullish(),
    /** `city` vem como "Jundiaí - SP"; `state` por extenso. */
    location: z.looseObject({ city: text, state: text, country: text }).nullish(),
    galleryJson: z.array(z.looseObject({ link: text, type: text })).nullish(),
  }),
  /** Despesas do lote além do lance (estadia, remoção), em reais. */
  paymentItems: z
    .array(
      z.looseObject({ value: reais.nullish(), mapDescriptionTranslator: z.looseObject({ pt_BR: text }).nullish() }),
    )
    .nullish(),
  groupOffer: z.looseObject({ commissionPercent: reais.nullish() }).nullish(),
  commercialCondition: z.looseObject({ auctioneerCommissionPercent: reais.nullish() }).nullish(),
});
export type SuperbidOffer = z.infer<typeof superbidOfferSchema>;

/**
 * Dado bruto guardado em `listings.raw`: a oferta como o site a descreve, sem quem está vencendo (só se há vencedor) e
 * sem telefones do vendedor; placa completa, chassi e Renavam saem do título e da descrição (D-40). Valores em reais.
 */
export const superbidRawSchema = z.object({
  offerId: z.string(),
  lotNumber: z.string().nullable(),
  /** "HONDA HR-V EX HS, 2024/2025, Placa FINAL 3 (SP),". */
  title: z.string(),
  /** Linhas da descrição, sem as de chassi. */
  description: z.array(z.string()),
  brand: z.string().nullable(),
  model: z.string().nullable(),
  categoryId: z.number().nullable(),
  subcategoryId: z.number().nullable(),
  subcategory: z.string().nullable(),
  statusCode: z.number(),
  removed: z.boolean(),
  hasWinner: z.boolean(),
  bidCount: z.number(),
  price: z.number().nullable(),
  initialBid: z.number().nullable(),
  auction: z.object({
    id: z.string(),
    name: z.string().nullable(),
    opensAt: z.iso.datetime().nullable(),
    endsAt: z.iso.datetime().nullable(),
  }),
  endsAt: z.iso.datetime().nullable(),
  location: z.object({ city: z.string().nullable(), state: z.string().nullable(), country: z.string().nullable() }),
  seller: z.string().nullable(),
  commissionPercent: z.number().nullable(),
  fees: z.array(z.object({ name: z.string().nullable(), value: z.number() })),
  photos: z.array(z.string()),
});
export type SuperbidRaw = z.infer<typeof superbidRawSchema>;

export function readSuperbidRaw(raw: unknown): SuperbidRaw | null {
  const parsed = superbidRawSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
