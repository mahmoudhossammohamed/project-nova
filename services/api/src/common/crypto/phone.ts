/** Blind-index / AAD purpose of stored phone numbers. */
export const PHONE_PURPOSE = 'phone-number';

const E164 = /^\+[1-9]\d{6,14}$/;

/** Accepts `+20 100-123-4567`, `+20(100)1234567`... and returns E.164 (`+201001234567`) or `null`. */
export function normalizePhone(raw: string): string | null {
  const compact = raw.trim().replace(/[\s().-]/g, '');
  return E164.test(compact) ? compact : null;
}

/** `+20******67`: enough for the owner to recognise the number, useless to anyone else. */
export function maskPhone(e164: string): string {
  return `${e164.slice(0, 3)}${'*'.repeat(Math.max(2, e164.length - 5))}${e164.slice(-2)}`;
}
