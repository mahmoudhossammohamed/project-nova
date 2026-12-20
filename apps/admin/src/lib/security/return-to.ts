const BLOCKED_PREFIXES = ['/login', '/session', '/api'];

/** Accepts only same-site relative paths (prevents open redirects after login/refresh). */
export function sanitizeReturnTo(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || raw.length > 512) return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  if (/[\u0000-\u001f\\]/.test(raw)) return fallback;
  try {
    const url = new URL(raw, 'http://placeholder.invalid');
    if (url.origin !== 'http://placeholder.invalid') return fallback;
    if (BLOCKED_PREFIXES.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`))) {
      return fallback;
    }
    return `${url.pathname}${url.search}`;
  } catch {
    return fallback;
  }
}
