const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

/**
 * Extract an optional caller-supplied idempotency key from the standard
 * `Idempotency-Key` header or `idempotency_key` JSON body property.
 * Returns null if absent or invalid.
 */
export function extractIdempotencyKey(
  request: Request,
  body?: Record<string, unknown> | null,
): string | null {
  const raw =
    request.headers.get("idempotency-key")
    ?? (typeof body?.idempotency_key === "string" ? body.idempotency_key : null);
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) return null;
  return trimmed;
}
