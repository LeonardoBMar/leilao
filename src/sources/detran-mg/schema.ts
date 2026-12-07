import { z } from "zod";

/**
 * Consulta interna `PDO/updateCountdown.php` do Detran-MG (a mesma que a tela usa a cada segundo): situação, valor e
 * tempo restante de vários lotes numa resposta. `arrematante` vem mascarado pelo próprio site ("xxx.xxx.xxx-xx") e
 * só interessa saber se existe; não é guardado.
 */
export const detranLiveLotSchema = z.looseObject({
  /** 1 e 2 em andamento, 3 e 5 encerrado, 4 cancelado (`js/Lotes/update.js` do site). */
  status: z.coerce.string(),
  /** Lance atual ou, sem lance, o valor inicial; nulo no lote encerrado sem lance. */
  valor: z.string().nullish(),
  valorIncremento: z.string().nullish(),
  arrematante: z.string().nullish(),
  /** Segundos até o fim; só em lote aberto. */
  tempo: z.number().nullish(),
});
export type DetranLiveLot = z.infer<typeof detranLiveLotSchema>;

/** Sem nenhum lote conhecido, o PHP do site devolve `[]` em vez de objeto vazio. */
export const detranLiveResponseSchema = z.union([
  z.record(z.string(), z.unknown()),
  z.array(z.unknown()).transform((): Record<string, unknown> => ({})),
]);

/** O que a lista do leilão diz de cada lote. `vehicle` é "MARCA/MODELO" (sem o ano), quando o site informa. */
export const cardSchema = z.object({
  lotId: z.string(),
  lotNumber: z.string(),
  condition: z.string().nullable(),
  vehicle: z.string().nullable(),
  year: z.number().int().nullable(),
  value: z.string().nullable(),
  photo: z.string().nullable(),
});
export type DetranCard = z.infer<typeof cardSchema>;

export const auctionSchema = z.object({
  id: z.string(),
  /** Número do leilão para o público ("Leilão 1875"), diferente do id interno da URL. */
  number: z.string().nullable(),
  city: z.string().nullable(),
  /** Pátio, já sem CPF ou CNPJ (o site às vezes escreve o documento de quem mantém o pátio). */
  yard: z.string().nullable(),
  /**
   * Encerramento do leilão, da página inicial; ou, para leilão já fora dela quando o lote foi visto encerrado sem fim
   * observado, a hora dessa leitura (aproximação). É o fim do lote quando a consulta de situação nunca deu o tempo.
   */
  closesAt: z.iso.datetime().nullish(),
});
export type DetranAuction = z.infer<typeof auctionSchema>;

/** Ficha do lote ("Informações Adicionais") e fotos. Lote encerrado perde fotos e anos (o site mostra "-"). */
export const pageSchema = z.object({ fields: z.record(z.string(), z.string()), photos: z.array(z.string()) });
export type DetranPage = z.infer<typeof pageSchema>;

/**
 * Dado bruto guardado em `listings.raw`. A revisita depois do fim parte dele: a lista do leilão sai do ar e a página do
 * lote perde fotos e anos, então só a situação é lida de novo (o coletor entrega o dado guardado, D-48).
 */
export const liveSnapshotSchema = z.object({
  status: z.string(),
  value: z.string().nullable(),
  increment: z.string().nullable(),
  /** Há arrematante (o site só mostra o documento mascarado; não guardamos nem isso). */
  hasWinner: z.boolean(),
  /** Fim calculado pelo tempo restante na última leitura com o lote aberto. */
  endsAt: z.iso.datetime().nullable(),
});
export type LiveSnapshot = z.infer<typeof liveSnapshotSchema>;

export const detranRawSchema = z.object({
  lotId: z.string(),
  auction: auctionSchema,
  card: cardSchema.nullable(),
  page: pageSchema.nullable(),
  live: liveSnapshotSchema,
});
export type DetranRaw = z.infer<typeof detranRawSchema>;

export function readDetranRaw(raw: unknown): DetranRaw | null {
  const parsed = detranRawSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
