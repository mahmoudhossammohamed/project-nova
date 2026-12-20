export interface SharePageModel {
  title: string;
  description: string;
  /** Canonical public URL of the shared content. */
  url: string;
  deepLink: string;
  imageUrl: string | null;
  type: 'user' | 'video' | 'project';
  /** Generic pages (private/removed/unknown content) must not be indexed. */
  generic: boolean;
  androidStoreUrl: string | null;
  iosStoreUrl: string | null;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

/** Escapes text for HTML element content and quoted attribute values. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"'`]/g, (c) => HTML_ESCAPES[c]);
}

/** Only absolute http(s) URLs may be rendered into `href`/`src` attributes. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Content-Security-Policy of the landing pages: no scripts, inline styles only, remote images. */
export const SHARE_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src http: https: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function renderSharePage(model: SharePageModel): string {
  const title = escapeHtml(model.title);
  const description = escapeHtml(model.description);
  const url = escapeHtml(model.url);
  const image = safeHttpUrl(model.imageUrl);
  const deepLink = escapeHtml(model.deepLink);
  const android = safeHttpUrl(model.androidStoreUrl);
  const ios = safeHttpUrl(model.iosStoreUrl);
  const ogType =
    model.type === 'video' ? 'video.other' : model.type === 'user' ? 'profile' : 'website';
  const twitterCard = image ? 'summary_large_image' : 'summary';

  const meta = [
    `<meta property="og:site_name" content="NOVA">`,
    `<meta property="og:type" content="${ogType}">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${url}">`,
    image ? `<meta property="og:image" content="${escapeHtml(image)}">` : '',
    `<meta name="twitter:card" content="${twitterCard}">`,
    `<meta name="twitter:title" content="${title}">`,
    `<meta name="twitter:description" content="${description}">`,
    image ? `<meta name="twitter:image" content="${escapeHtml(image)}">` : '',
    model.generic ? `<meta name="robots" content="noindex">` : '',
  ].filter(Boolean);

  const stores = [
    android ? `<a class="store" href="${escapeHtml(android)}">Get it on Google Play</a>` : '',
    ios ? `<a class="store" href="${escapeHtml(ios)}">Download on the App Store</a>` : '',
  ].filter(Boolean);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
${meta.join('\n')}
<style>
body{font-family:system-ui,sans-serif;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;background:#0b0b10;color:#f4f4f8}
main{max-width:420px;padding:24px;text-align:center}
img{max-width:100%;border-radius:12px;margin-bottom:16px}
a{display:inline-block;margin:6px;padding:12px 20px;border-radius:999px;background:#6c5ce7;color:#fff;text-decoration:none}
a.store{background:#2d2d3a}
p{color:#b8b8c8}
</style>
</head>
<body>
<main>
${image ? `<img src="${escapeHtml(image)}" alt="">` : ''}
<h1>${title}</h1>
<p>${description}</p>
<a href="${deepLink}">Open in the NOVA app</a>
${stores.length ? `<div>${stores.join('')}</div>` : ''}
</main>
</body>
</html>
`;
}
