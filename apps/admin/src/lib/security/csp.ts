export interface CspOptions {
  nonce: string;
  isDev: boolean;
  /** Origins media/XHR may be fetched from (API + CDN). */
  connectOrigins: string[];
}

/**
 * Nonce based Content-Security-Policy (no `unsafe-eval` in production).
 * `style-src 'unsafe-inline'` is kept because chart libraries and React style props emit inline styles;
 * scripts are the XSS-relevant surface and stay nonce + strict-dynamic only.
 */
export function buildCsp({ nonce, isDev, connectOrigins }: CspOptions): string {
  const origins = [...new Set(connectOrigins)].join(' ');
  const directives: Array<[string, string]> = [
    ['default-src', "'self'"],
    ['script-src', `'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`],
    ['style-src', "'self' 'unsafe-inline'"],
    ['img-src', `'self' data: blob: ${origins}`.trim()],
    ['media-src', `'self' blob: ${origins}`.trim()],
    ['font-src', "'self' data:"],
    ['connect-src', `'self' ${origins}${isDev ? ' ws: wss:' : ''}`.trim()],
    ['worker-src', "'self' blob:"],
    ['object-src', "'none'"],
    ['base-uri', "'self'"],
    ['form-action', "'self'"],
    ['frame-ancestors', "'none'"],
  ];
  const policy = directives.map(([k, v]) => `${k} ${v}`).join('; ');
  return isDev ? policy : `${policy}; upgrade-insecure-requests`;
}

export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
