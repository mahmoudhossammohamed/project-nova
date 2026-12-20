'use client';

import { useTransition } from 'react';
import { setLocaleAction } from '@/actions/preferences';
import { LOCALES, type Locale } from '@/i18n/config';
import { useI18n } from '@/i18n/client';

const NAMES: Record<Locale, string> = { en: 'English', ar: 'العربية' };

export function LocaleSwitch() {
  const { locale, t } = useI18n();
  const [pending, startTransition] = useTransition();
  return (
    <label className="inline-flex items-center gap-2 text-xs text-muted">
      <span className="sr-only">{t('shell.language')}</span>
      <select
        value={locale}
        disabled={pending}
        onChange={(e) => startTransition(() => setLocaleAction(e.target.value))}
        className="h-8 rounded-md border border-line bg-surface px-2 text-sm text-fg"
      >
        {LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {NAMES[l]}
          </option>
        ))}
      </select>
    </label>
  );
}
