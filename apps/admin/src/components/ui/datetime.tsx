'use client';

import { useI18n } from '@/i18n/client';
import { formatDate, formatDateTime } from '@/lib/format';

/** Timestamp rendered in UTC (stable between server and client) inside a semantic `<time>`. */
export function DateTime({
  value,
  dateOnly,
  fallback,
}: {
  value: string | number | Date | null | undefined;
  dateOnly?: boolean;
  fallback?: string;
}) {
  const { locale } = useI18n();
  if (value === null || value === undefined || value === '')
    return <span className="text-muted">{fallback ?? '—'}</span>;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return <span className="text-muted">{fallback ?? '—'}</span>;
  const text = dateOnly ? formatDate(date, locale) : formatDateTime(date, locale);
  return (
    <time
      dateTime={date.toISOString()}
      title={`${date.toISOString()} (UTC)`}
      className="whitespace-nowrap"
    >
      {text}
    </time>
  );
}
