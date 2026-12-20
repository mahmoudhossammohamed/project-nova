export type QueryValue = string | number | boolean | null | undefined;
export type Query = Record<string, QueryValue>;

/** Serialises a query object, skipping empty values. */
export function buildQueryString(query: Query | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

/** URL-encodes a path segment and rejects anything that is not an opaque identifier. */
export function seg(value: string): string {
  if (!SEGMENT.test(value)) throw new RangeError('Invalid path segment');
  return encodeURIComponent(value);
}

export function isValidId(value: string | undefined): value is string {
  return typeof value === 'string' && SEGMENT.test(value);
}
