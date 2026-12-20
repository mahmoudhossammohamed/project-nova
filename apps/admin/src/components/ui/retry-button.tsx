'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { useT } from '@/i18n/client';
import { Button } from './button';

/** Re-runs the server render of the current route (re-fetching the failed data). */
export function RetryButton({ label }: { label?: string }) {
  const router = useRouter();
  const t = useT();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="secondary"
      loading={pending}
      onClick={() => startTransition(() => router.refresh())}
    >
      {label ?? t('common.retry')}
    </Button>
  );
}
