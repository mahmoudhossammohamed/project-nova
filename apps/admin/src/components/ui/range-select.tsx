'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useT } from '@/i18n/client';
import { cn } from '@/lib/cn';
import { RANGE_DAYS, type RangeDays } from '@/lib/date-range';
import { buildHref } from '@/lib/table/params';

/** Date-range switcher (7/30/90 days) kept in `?range=`; every option is a plain link. */
export function RangeSelect({ value }: { value: RangeDays }) {
  const t = useT();
  const pathname = usePathname();
  const search = useSearchParams();
  const current = Object.fromEntries(search.entries());
  const labels: Record<RangeDays, string> = {
    7: t('common.last7Days'),
    30: t('common.last30Days'),
    90: t('common.last90Days'),
  };
  return (
    <nav
      aria-label={t('common.dateRange')}
      className="inline-flex rounded-lg border border-line bg-surface p-0.5"
    >
      {RANGE_DAYS.map((days) => (
        <Link
          key={days}
          href={buildHref(pathname, current, { range: days })}
          replace
          scroll={false}
          aria-current={value === days ? 'true' : undefined}
          className={cn(
            'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
            value === days ? 'bg-brand text-brand-fg' : 'text-muted hover:text-fg',
          )}
        >
          {labels[days]}
        </Link>
      ))}
    </nav>
  );
}
