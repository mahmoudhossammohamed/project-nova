'use client';

import type { ReactNode } from 'react';
import { useT } from '@/i18n/client';
import type { ApiErrorView } from '@/lib/api/errors';
import { cn } from '@/lib/cn';
import { RetryButton } from './retry-button';

/** Human text for an API failure: localised by code first, then the API's own message. */
export function useErrorMessage() {
  const t = useT();
  return (error: Pick<ApiErrorView, 'code' | 'message' | 'status'>) => {
    const byCode = t.dynamic(`errors.codes.${error.code}`, '');
    if (byCode) return byCode;
    if (error.status >= 500) return t('errors.generic');
    return error.message || t('errors.generic');
  };
}

export function ErrorState({
  error,
  title,
  retry = true,
  className,
  action,
}: {
  error?: ApiErrorView;
  title?: string;
  retry?: boolean;
  className?: string;
  action?: ReactNode;
}) {
  const t = useT();
  const message = useErrorMessage();
  const forbidden = error?.status === 403;
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center rounded-xl border border-bad/30 bg-bad-soft px-6 py-10 text-center',
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="mb-3 flex size-11 items-center justify-center rounded-full bg-surface text-bad"
      >
        <svg
          viewBox="0 0 24 24"
          className="size-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M12 9v4m0 4h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        </svg>
      </div>
      <h3 className="text-base font-semibold text-fg">
        {title ?? (forbidden ? t('noAccess.inline') : t('errors.loadFailed'))}
      </h3>
      {error ? <p className="mt-1 max-w-lg text-sm text-muted">{message(error)}</p> : null}
      {error?.requestId ? (
        <p className="mt-1 font-mono text-xs text-muted">
          {t('errors.requestId', { id: error.requestId })}
        </p>
      ) : null}
      <div className="mt-4 flex gap-2">
        {retry && !forbidden ? <RetryButton /> : null}
        {action}
      </div>
    </div>
  );
}
