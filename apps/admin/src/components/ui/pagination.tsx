'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useT } from '@/i18n/client';
import { formatNumber } from '@/lib/format';
import { PAGE_SIZES, buildHref } from '@/lib/table/params';
import { cn } from '@/lib/cn';
import { buttonClasses } from './button';

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** URL-synced pager: every control is a link to `?page=`/`?pageSize=` (works without JS). */
export function Pagination({ page, pageSize, total, totalPages }: PaginationProps) {
  const t = useT();
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const current = Object.fromEntries(search.entries());
  const href = (patch: Record<string, string | number | null>) =>
    buildHref(pathname, current, patch);

  const pages = Math.max(1, totalPages);
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const hasPrev = page > 1;
  const hasNext = page < pages;
  const sizes = PAGE_SIZES.includes(pageSize as (typeof PAGE_SIZES)[number])
    ? PAGE_SIZES
    : [...PAGE_SIZES, pageSize].sort((a, b) => a - b);

  const link = (enabled: boolean, target: number, label: string) =>
    enabled ? (
      <Link
        href={href({ page: target })}
        className={buttonClasses('secondary', 'sm')}
        rel={target < page ? 'prev' : 'next'}
      >
        {label}
      </Link>
    ) : (
      <span aria-disabled="true" className={cn(buttonClasses('secondary', 'sm'), 'opacity-55')}>
        {label}
      </span>
    );

  return (
    <nav
      aria-label={t('common.pagination')}
      className="flex flex-wrap items-center justify-between gap-3 px-1 py-3 text-sm"
    >
      <p className="text-muted" aria-live="polite">
        {t('common.showing', {
          from: formatNumber(from, t.locale),
          to: formatNumber(to, t.locale),
          total: formatNumber(total, t.locale),
        })}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-muted">
          <span>{t('common.rowsPerPage')}</span>
          <select
            value={pageSize}
            onChange={(e) => router.push(href({ pageSize: Number(e.target.value) }))}
            className="h-8 rounded-md border border-line bg-surface px-2 text-fg"
          >
            {sizes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <span className="text-muted">
          {t('common.pageOf', {
            page: formatNumber(page, t.locale),
            totalPages: formatNumber(pages, t.locale),
          })}
        </span>
        <div className="flex gap-2">
          {link(hasPrev, page - 1, t('common.previous'))}
          {link(hasNext, page + 1, t('common.next'))}
        </div>
      </div>
    </nav>
  );
}
