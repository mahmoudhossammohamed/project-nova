import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale, negotiateLocale, type Locale } from './config';
import { createTranslator, type Translator } from './translate';

export const getLocale = cache(async (): Promise<Locale> => {
  const stored = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(stored)) return stored;
  try {
    return negotiateLocale((await headers()).get('accept-language'));
  } catch {
    return DEFAULT_LOCALE;
  }
});

export async function getTranslator(): Promise<Translator> {
  return createTranslator(await getLocale());
}
