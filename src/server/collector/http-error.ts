const MAX_ERROR_LENGTH = 500;
const MAX_CAUSE_DEPTH = 3;
const FALLBACK_ERROR = "erro desconhecido";

/** Formata erro de rede/TLS preservando `error.code` e `cause` legíveis sem quebras de linha. */
export function formatFetchError(error: unknown): string {
  if (!(error instanceof Error)) {
    return truncateError(stringifyUnknownError(error) || FALLBACK_ERROR);
  }
  const seen = new Set<unknown>([error]);
  const base = joinCodeAndMessage(readErrorCode(error), normalizeErrorText(error.message));
  const detail =
    error instanceof AggregateError && error.errors.length > 0
      ? joinAggregateDetails(error.errors, MAX_CAUSE_DEPTH, seen)
      : extractCauseDetail(error.cause, MAX_CAUSE_DEPTH, seen);

  if (base && detail && detail !== base) return truncateError(`${base} (${detail})`);
  return truncateError(base || detail || normalizeErrorText(error.name) || FALLBACK_ERROR);
}

function extractCauseDetail(cause: unknown, remainingDepth: number, seen: Set<unknown>): string {
  if (remainingDepth <= 0 || cause == null) return "";
  if (typeof cause === "string") return normalizeErrorText(cause);
  if (typeof cause !== "object" || seen.has(cause)) return "";
  seen.add(cause);

  if (cause instanceof AggregateError && cause.errors.length > 0) {
    const joined = joinAggregateDetails(cause.errors, remainingDepth, seen);
    if (joined) return joined;
  }

  const code = readErrorCode(cause);
  const message =
    cause instanceof Error
      ? normalizeErrorText(cause.message)
      : "message" in cause && typeof cause.message === "string"
        ? normalizeErrorText(cause.message)
        : "";
  const direct = joinCodeAndMessage(code, message);
  if (direct) return direct;

  if ("cause" in cause) return extractCauseDetail(cause.cause, remainingDepth - 1, seen);
  return "";
}

function joinAggregateDetails(items: readonly unknown[], remainingDepth: number, seen: Set<unknown>): string {
  const parts = new Set<string>();
  for (const item of items) {
    const text = extractCauseDetail(item, remainingDepth - 1, seen);
    if (text) parts.add(text);
  }
  return [...parts].join("; ");
}

function readErrorCode(value: object): string {
  return "code" in value && typeof value.code === "string" ? normalizeErrorText(value.code) : "";
}

function joinCodeAndMessage(code: string, message: string): string {
  if (code && message) return message.includes(code) ? message : `${code}: ${message}`;
  return code || message;
}

function stringifyUnknownError(error: unknown): string {
  try {
    return normalizeErrorText(String(error));
  } catch {
    return "";
  }
}

function normalizeErrorText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncateError(text: string): string {
  return text.length > MAX_ERROR_LENGTH ? `${text.slice(0, MAX_ERROR_LENGTH - 1)}…` : text;
}
