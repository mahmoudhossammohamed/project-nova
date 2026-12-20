'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useT } from '@/i18n/client';
import { buildHref, nextSort } from '@/lib/table/params';

/** Column header that links to the next sort state (asc → desc) while preserving other params. */
export function SortHeader({
  label,
  column,
  order,
}: {
  label: string;
  column: string;
  /** Present when this column is the active sort. */
  order?: 'asc' | 'desc';
}) {
  const t = useT();
  const pathname = usePathname();
  const search = useSearchParams();
  const current = Object.fromEntries(search.entries());
  const next = nextSort({ sort: order ? column : undefined, order: order ?? 'desc' }, column);
  return (
    <Link
      href={buildHref(pathname, current, { sort: next.sort, order: next.order })}
      className="inline-flex items-center gap-1 uppercase hover:text-fg"
    >
      <span>{label}</span>
      <svg viewBox="0 0 12 12" aria-hidden="true" className="size-3" fill="currentColor">
        <path d="M6 1 9.5 5h-7L6 1Z" opacity={order === 'asc' ? 1 : 0.3} />
        <path d="M6 11 2.5 7h7L6 11Z" opacity={order === 'desc' ? 1 : 0.3} />
      </svg>
      <span className="sr-only">
        {order
          ? order === 'asc'
            ? t('common.sortedAscending')
            : t('common.sortedDescending')
          : t('common.sortBy', { column: label })}
      </span>
    </Link>
  );
}
