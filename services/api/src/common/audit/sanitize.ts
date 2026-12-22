const SENSITIVE_KEY =
  /pass(word)?|secret|token|authorization|cookie|signature|hash|credential|apikey|api_key|otp|mfa|recovery|idtoken|phone|\bcode\b/i;
const MAX_STRING_LENGTH = 500;
const MAX_DEPTH = 4;
const MAX_ENTRIES = 50;

/**
 * Makes audit metadata safe to persist: secret-looking keys are replaced by `[redacted]`, long strings
 * are truncated and depth/size are bounded. Never put secrets or message content in audit metadata anyway.
 */
export function sanitizeAuditMetadata(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value))
    return value.slice(0, MAX_ENTRIES).map((v) => sanitizeAuditMetadata(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>).slice(0, MAX_ENTRIES)) {
      out[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : sanitizeAuditMetadata(v, depth + 1);
    }
    return out;
  }
  return String(value);
}
