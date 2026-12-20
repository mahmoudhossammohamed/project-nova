export interface OriginCheckInput {
  method: string;
  origin: string | null;
  host: string | null;
  forwardedHost?: string | null;
  secFetchSite?: string | null;
  /** Extra allowed hosts (e.g. reverse-proxy public host names). */
  allowedHosts?: string[];
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function hostOf(value: string): string | null {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * CSRF defence for state-changing requests: the browser-supplied `Origin` must match the host the
 * request was addressed to. A missing Origin is only accepted when `Sec-Fetch-Site` proves it is not
 * cross-site. Complements SameSite=Lax on the session cookie.
 */
export function isSameOriginRequest(input: OriginCheckInput): boolean {
  if (SAFE_METHODS.has(input.method.toUpperCase())) return true;

  const accepted = new Set<string>();
  for (const h of [input.forwardedHost, input.host]) {
    const first = h?.split(',')[0]?.trim().toLowerCase();
    if (first) accepted.add(first);
  }
  for (const h of input.allowedHosts ?? []) accepted.add(h.toLowerCase());

  if (input.origin) {
    if (input.origin === 'null') return false;
    const originHost = hostOf(input.origin);
    return originHost !== null && accepted.has(originHost);
  }
  return input.secFetchSite === 'same-origin' || input.secFetchSite === 'none';
}
