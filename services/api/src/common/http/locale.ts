import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

export const SUPPORTED_LOCALES = ['en', 'ar'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** Picks the best supported locale from an `Accept-Language` header value (q-values honoured). */
export function resolveLocale(header: string | string[] | undefined | null): Locale {
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (!raw) return DEFAULT_LOCALE;
  const candidates = raw
    .split(',')
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find(Boolean);
      return {
        lang: (tag ?? '').trim().toLowerCase().split('-')[0] ?? '',
        q: q ? Number(q) : 1,
        index,
      };
    })
    .filter((c) => c.lang && Number.isFinite(c.q) && c.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const c of candidates) {
    if ((SUPPORTED_LOCALES as readonly string[]).includes(c.lang)) return c.lang as Locale;
  }
  return DEFAULT_LOCALE;
}

/** Resolves a user setting/language string (`ar`, `ar-SA`, …) to a supported locale. */
export function normalizeLocale(value: string | null | undefined): Locale {
  return resolveLocale(value ?? undefined);
}

/** Parameter decorator: the request locale derived from `Accept-Language` (`'en' | 'ar'`). */
export const RequestLocale = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Locale => {
    const req = ctx.switchToHttp().getRequest<Request>();
    return resolveLocale(req.headers['accept-language']);
  },
);
