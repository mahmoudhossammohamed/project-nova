'use client';

import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useT();
  useEffect(() => {
    // Only the digest (a server-side correlation id) is logged; messages may contain sensitive detail.
    console.error('admin render error', error.digest ?? 'client');
  }, [error]);
  return (
    <main
      role="alert"
      className="flex min-h-dvh flex-col items-center justify-center gap-3 px-4 text-center"
    >
      <h1 className="text-xl font-semibold">{t('errors.unexpectedTitle')}</h1>
      <p className="max-w-md text-sm text-muted">{t('errors.generic')}</p>
      {error.digest ? (
        <p className="font-mono text-xs text-muted">
          {t('errors.requestId', { id: error.digest })}
        </p>
      ) : null}
      <Button variant="primary" onClick={reset}>
        {t('common.retry')}
      </Button>
    </main>
  );
}
