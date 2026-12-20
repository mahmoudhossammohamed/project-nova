'use client';

import { useI18n } from '@/i18n/client';
import { formatPercent } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { RetentionAnalytics } from '@/lib/api/schemas';

/** Retention cohorts as an accessible heat table (colour is redundant with the printed percentage). */
export function RetentionHeatTable({
  cohorts,
  caption,
}: {
  cohorts: RetentionAnalytics['cohorts'];
  caption: string;
}) {
  const { t, locale } = useI18n();
  const columns = [
    { key: 'd1', label: t('analytics.retention.d1') },
    { key: 'd7', label: t('analytics.retention.d7') },
    { key: 'd30', label: t('analytics.retention.d30') },
  ] as const;

  if (cohorts.length === 0)
    return <p className="py-8 text-center text-sm text-muted">{t('analytics.retention.empty')}</p>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-96 border-separate border-spacing-1 text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="text-xs text-muted">
            <th scope="col" className="px-2 py-1 text-start font-semibold">
              {t('analytics.retention.cohort')}
            </th>
            <th scope="col" className="px-2 py-1 text-end font-semibold">
              {t('analytics.retention.size')}
            </th>
            {columns.map((c) => (
              <th key={c.key} scope="col" className="px-2 py-1 text-center font-semibold">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cohorts.map((cohort) => (
            <tr key={cohort.cohortDate}>
              <th scope="row" className="px-2 py-1 text-start font-normal whitespace-nowrap">
                {new Date(cohort.cohortDate).toISOString().slice(0, 10)}
              </th>
              <td className="px-2 py-1 text-end tabular-nums">
                {new Intl.NumberFormat(locale).format(cohort.size)}
              </td>
              {columns.map((c) => {
                const value = cohort[c.key];
                // Rates may arrive as 0..1 or 0..100; normalise for display.
                const ratio = value === null ? null : value > 1 ? value / 100 : value;
                return (
                  <td
                    key={c.key}
                    className={cn(
                      'rounded-md px-2 py-1 text-center tabular-nums',
                      ratio === null && 'bg-subtle text-muted',
                    )}
                    style={
                      ratio === null
                        ? undefined
                        : {
                            background: `color-mix(in oklab, var(--brand) ${Math.round(Math.min(1, ratio) * 40) + 8}%, var(--surface))`,
                          }
                    }
                  >
                    {ratio === null
                      ? t('analytics.retention.pending')
                      : formatPercent(ratio, locale)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
