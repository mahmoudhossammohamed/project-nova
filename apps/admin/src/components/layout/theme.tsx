'use client';

import { useEffect, useState } from 'react';
import { useT } from '@/i18n/client';
import { cn } from '@/lib/cn';

export const THEME_STORAGE_KEY = 'nova_admin_theme';
export type ThemePreference = 'light' | 'dark' | 'system';

/** Runs before first paint (nonce'd inline script) so the page never flashes the wrong theme. */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('${THEME_STORAGE_KEY}');var d=p==='dark'||((p!=='light')&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;

function applyTheme(pref: ThemePreference) {
  const dark =
    pref === 'dark' ||
    (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

export function ThemeToggle() {
  const t = useT();
  const [pref, setPref] = useState<ThemePreference>('system');

  useEffect(() => {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser-only storage after hydration
    if (stored === 'light' || stored === 'dark') setPref(stored);
  }, []);

  useEffect(() => {
    if (pref !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [pref]);

  const choose = (next: ThemePreference) => {
    setPref(next);
    try {
      if (next === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
      else localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage may be blocked; the choice still applies for this page view.
    }
    applyTheme(next);
  };

  const options: Array<{ value: ThemePreference; label: string }> = [
    { value: 'light', label: t('shell.themeLight') },
    { value: 'system', label: t('shell.themeSystem') },
    { value: 'dark', label: t('shell.themeDark') },
  ];

  return (
    <div
      role="radiogroup"
      aria-label={t('shell.theme')}
      className="inline-flex rounded-md border border-line bg-surface p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={pref === o.value}
          onClick={() => choose(o.value)}
          className={cn(
            'rounded px-2 py-1 text-xs font-medium transition-colors',
            pref === o.value ? 'bg-brand text-brand-fg' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
