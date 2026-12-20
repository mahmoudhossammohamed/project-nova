import { en } from './messages/en';
import { ar } from './messages/ar';
import type { Locale } from './config';

type Messages = typeof en;
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

type Paths<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string
    ? `${P}${K}`
    : T[K] extends object
      ? Paths<T[K], `${P}${K}.`>
      : never;
}[keyof T & string];

export type MessageKey = Paths<Messages>;
export type TranslateParams = Record<string, string | number>;
export type Translator = {
  (key: MessageKey, params?: TranslateParams): string;
  /** Looks up a dynamically built key (e.g. enum labels); falls back to `fallback`. */
  dynamic(key: string, fallback?: string, params?: TranslateParams): string;
  locale: Locale;
};

const catalogues: Record<Locale, DeepPartial<Messages>> = { en, ar };

function lookup(source: unknown, key: string): string | undefined {
  let node: unknown = source;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}

/** English is the source catalogue; other locales may be partial and fall back to it. */
export function createTranslator(locale: Locale): Translator {
  const resolve = (key: string, params?: TranslateParams, fallback?: string): string => {
    const text = lookup(catalogues[locale], key) ?? lookup(en, key) ?? fallback ?? key;
    return interpolate(text, params);
  };
  const t = ((key: MessageKey, params?: TranslateParams) => resolve(key, params)) as Translator;
  t.dynamic = (key, fallback, params) => resolve(key, params, fallback);
  t.locale = locale;
  return t;
}
