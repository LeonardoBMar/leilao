import { z } from "zod";

/**
 * Leiloeiros do rodízio do Detran-SC que usam a plataforma Astavero: a mesma aplicação e a mesma API em cada site.
 * Os demais do rodízio usam outras plataformas (docs/FONTES-PENDENTES.md, linha 29).
 */
export const ASTAVERO_SITE_KEYS = ["maxter", "krobel", "deltta", "damiani"] as const;
export type AstaveroSite = (typeof ASTAVERO_SITE_KEYS)[number];

/**
 * Respostas da API JSON da plataforma Astavero, a mesma que a tela dos sites usa (docs/PLANO-COLETA.md §2.10). Os
 * objetos trazem mais campos do que estes; só o que o adaptador lê é validado, e o resto não é guardado.
 */

/** Lote em `POST /app/lotes`: a lista de todos os lotes abertos do site, de qualquer comitente. */
export const astaveroListedLotSchema = z.looseObject({
  id: z.string(),
  /** Id do leilão do lote. */
  leilao: z.string(),
  /** Comitente: "DEPARTAMENTO ESTADUAL DE TRÂNSITO" nos leilões do Detran-SC. */
  vara: z.string(),
});

export const astaveroListSchema = z.looseObject({
  lotes: z.array(z.unknown()),
  /** `count` é o total anunciado; `pages` e `page` vêm preenchidos quando se informa `limite` e `page`. */
  pag: z
    .looseObject({
      count: z.number().nullish(),
      pages: z.number().nullish(),
      page: z.number().nullish(),
    })
    .nullish(),
});

const reais = z.number().nonnegative();
const text = z.string().nullish();

/**
 * Lote em `POST /app/pregao/lote`. A lista de lances (`l`) traz nome, CPF, apelido e IP de quem deu o lance: só o valor é
 * lido. O comitente (`p`) e o dono do veículo (`w`) também ficam de fora.
 */
export const astaveroLotSchema = z.looseObject({
  _id: z.string(),
  lote: z.coerce.string(),
  nome: z.string(),
  status: z.string(),
  motivo: text,
  sucata: z.boolean().nullish(),
  /** Ficha em HTML: nome, ano, placa, motor, chassi. */
  detalhada: text,
  /** Valores em reais. `comissao` em porcentagem. */
  v: z.looseObject({
    avaliacao: reais.nullish(),
    primeira: reais.nullish(),
    incremento: reais.nullish(),
    comissao: reais.nullish(),
  }),
  /** Pátio onde o veículo está. */
  d: z.looseObject({ nome: text, cidade: text, uf: text, bairro: text, endereco: text }).nullish(),
  datas: z.looseObject({
    /** Início do pregão (os lotes fecham um a um a partir daí). */
    leilao: text,
    /** Abertura para lances. */
    inicial: text,
    /** Fechamento do lote; nulo enquanto aberto e no lote retirado. */
    encerrado: text,
  }),
  anexos: z.array(z.looseObject({ type: z.string(), private: z.boolean().nullish(), url: z.string() })).nullish(),
  l: z.array(z.looseObject({ valor: reais })).nullish(),
});
export type AstaveroLot = z.infer<typeof astaveroLotSchema>;

/** Id desconhecido volta `{"lote": null}`. */
export const astaveroLotResponseSchema = z.looseObject({ lote: z.unknown() });

/**
 * Dado bruto guardado em `listings.raw`: o lote como o site o descreve, já sem placa, motor e chassi da ficha e sem nada
 * de quem deu lance (de cada lance, só o valor). Valores em reais, como o site escreve.
 */
export const detranScRawSchema = z.object({
  site: z.enum(ASTAVERO_SITE_KEYS),
  auctionId: z.string(),
  lotId: z.string(),
  lotNumber: z.string(),
  /** "AUTOMÓVEL FIAT/PALIO EX Ano: 2001/2002". */
  name: z.string(),
  status: z.string(),
  /** Motivo da retirada, quando o site informa. */
  reason: z.string().nullable(),
  salvage: z.boolean(),
  /** Linhas da ficha além do nome e do ano, sem identificadores do veículo. */
  details: z.array(z.string()),
  appraisal: z.number().nullable(),
  startingBid: z.number().nullable(),
  commissionPercent: z.number().nullable(),
  yard: z.object({
    name: z.string().nullable(),
    city: z.string().nullable(),
    state: z.string().nullable(),
    address: z.string().nullable(),
  }),
  auctionAt: z.iso.datetime().nullable(),
  opensAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  photos: z.array(z.string()),
  /** Valores dos lances, do maior para o menor. */
  bids: z.array(z.number()),
});
export type DetranScRaw = z.infer<typeof detranScRawSchema>;

export function readDetranScRaw(raw: unknown): DetranScRaw | null {
  const parsed = detranScRawSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
