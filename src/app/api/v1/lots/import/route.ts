import { type NextRequest, NextResponse } from "next/server";
import type { z } from "zod";

import { bps, cents } from "@/domain/money";
import { apiImportLotSchema } from "@/features/lots/import-schemas";
import { API_V1_HEADERS, apiError, authenticateBearerRequest } from "@/server/api-auth";
import { importExternalLotForOwner } from "@/server/import-lot";
import { checkUserRateLimit } from "@/server/rate-limit";

/**
 * `POST /api/v1/lots/import` (ARCHITECTURE §17, D-98):
 * Importa um lote estruturado via `Authorization: Bearer <token>`, cria leilão/lote/rascunho em transação
 * e devolve o lance máximo inicial e a faixa histórica de mercado.
 */

const MAX_BODY_BYTES = 64 * 1024;
const RATE_LIMIT_PER_MIN = 20;

type BodyReadResult = { ok: true; data: unknown } | { ok: false; response: NextResponse };

async function readStreamWithinLimit(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<string | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readLimitedJsonBody(request: NextRequest, maxBytes: number): Promise<BodyReadResult> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return { ok: false, response: apiError(400, "invalid_request", "Envie o corpo em application/json.") };
  }
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, response: apiError(413, "payload_too_large", "Corpo acima do limite de 64 KB.") };
  }

  let rawBody: string | null;
  if (request.body) {
    rawBody = await readStreamWithinLimit(request.body, maxBytes);
  } else {
    const text = await request.text();
    rawBody = Buffer.byteLength(text, "utf8") > maxBytes ? null : text;
  }
  if (rawBody === null) {
    return { ok: false, response: apiError(413, "payload_too_large", "Corpo acima do limite de 64 KB.") };
  }

  try {
    return { ok: true, data: JSON.parse(rawBody) };
  } catch {
    return { ok: false, response: apiError(400, "invalid_request", "JSON malformado.") };
  }
}

function formatFieldErrors(error: z.ZodError): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_root";
    const list = fieldErrors[key] ?? [];
    list.push(issue.message);
    fieldErrors[key] = list;
  }
  return fieldErrors;
}

const optionalCents = (value: number | null | undefined) => (value != null ? cents(value) : null);

function toImportLotInput(body: z.infer<typeof apiImportLotSchema>): Parameters<typeof importExternalLotForOwner>[1] {
  return {
    auctioneer: body.auctioneer,
    auctionName: body.auctionName ?? `${body.auctioneer} (API)`,
    lotNumber: body.lotNumber,
    brand: body.brand,
    model: body.model,
    vehicleVersion: body.vehicleVersion ?? null,
    manufactureYear: body.manufactureYear ?? null,
    modelYear: body.modelYear,
    mileageKm: body.mileageKm ?? null,
    fuel: body.fuel ?? null,
    damageLevel: body.damageLevel ?? null,
    isMotorcycle: body.isMotorcycle ?? false,
    currentBidCents: optionalCents(body.currentBidCents),
    commissionRateBps: body.commissionRateBps != null ? bps(body.commissionRateBps) : null,
    otherFeesCents: optionalCents(body.otherFeesCents),
    fipeValueCents: optionalCents(body.fipeValueCents),
    fipeRefMonth: null,
    city: body.city ?? null,
    state: body.state ?? null,
    startsAt: body.startsAt ? new Date(body.startsAt) : null,
    lotUrl: body.lotUrl ?? null,
    notes: body.notes ?? null,
  };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await authenticateBearerRequest(request);
  if (!auth.ok) return auth.response;

  const limit = checkUserRateLimit(auth.user.id, "api:v1:lots:import", RATE_LIMIT_PER_MIN, 60_000);
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Limite de requisições atingido. Aguarde antes de tentar novamente.", {
      headers: { "Retry-After": String(limit.retryAfterSeconds) },
    });
  }

  const bodyRead = await readLimitedJsonBody(request, MAX_BODY_BYTES);
  if (!bodyRead.ok) return bodyRead.response;

  const parsed = apiImportLotSchema.safeParse(bodyRead.data);
  if (!parsed.success) {
    return apiError(422, "validation_failed", "Revise os campos destacados.", {
      fields: formatFieldErrors(parsed.error),
    });
  }

  try {
    const created = await importExternalLotForOwner(auth.user.id, toImportLotInput(parsed.data));
    if (!created.ok) {
      return apiError(409, "duplicate_lot_number", "Já existe um lote com este número neste leilão.");
    }
    return NextResponse.json(
      { data: created.value },
      { status: 201, headers: { ...API_V1_HEADERS, Location: `/lotes/${created.value.lotId}` } },
    );
  } catch (error) {
    console.error("Erro em POST /api/v1/lots/import:", error instanceof Error ? error.message : "unknown");
    return apiError(500, "internal_error", "Não foi possível importar o lote agora.");
  }
}
