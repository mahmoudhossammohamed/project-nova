import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Pagination, type PaginationProps } from './pagination';
import { SortHeader } from './sort-header';
import { TableSkeleton } from './skeleton';

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** API sort field; when set the header becomes a sort link. */
  sortKey?: string;
  align?: 'start' | 'end' | 'center';
  /** Hide the column below this breakpoint to keep narrow layouts readable. */
  hideBelow?: 'sm' | 'md' | 'lg';
  className?: string;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Visually hidden table caption (accessible name). */
  caption: string;
  /** Current sort state from the URL. */
  sort?: { sort: string | undefined; order: 'asc' | 'desc' };
  pagination?: PaginationProps;
  /** Per-row actions (rendered in a trailing column). */
  rowActions?: (row: T) => ReactNode;
  actionsLabel?: string;
  loading?: boolean;
  /** Rendered instead of the table when there are no rows. */
  empty?: ReactNode;
  /** Rendered instead of the table when loading failed. */
  error?: ReactNode;
  /** Link target for the first column text (makes rows keyboard friendly). */
  rowHref?: (row: T) => string | undefined;
}

const hide = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
} as const;
const alignClass = { start: 'text-start', end: 'text-end', center: 'text-center' } as const;

/**
 * Presentational, server-driven data table: sorting and paging are links that change the URL, the
 * parent page fetches the slice. Compatible with server components (no hooks, no client state).
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  caption,
  sort,
  pagination,
  rowActions,
  actionsLabel = 'Actions',
  loading,
  empty,
  error,
  rowHref,
}: DataTableProps<T>) {
  if (error) return <>{error}</>;
  if (loading) return <TableSkeleton columns={columns.length} />;
  if (rows.length === 0 && empty) return <>{empty}</>;

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-subtle text-xs uppercase tracking-wide text-muted">
            <tr>
              {columns.map((col) => {
                const sorted = col.sortKey && sort?.sort === col.sortKey ? sort.order : undefined;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={
                      col.sortKey
                        ? sorted === 'asc'
                          ? 'ascending'
                          : sorted === 'desc'
                            ? 'descending'
                            : 'none'
                        : undefined
                    }
                    className={cn(
                      'px-4 py-3 font-semibold',
                      alignClass[col.align ?? 'start'],
                      col.hideBelow && hide[col.hideBelow],
                    )}
                  >
                    {col.sortKey ? (
                      <SortHeader label={col.header} column={col.sortKey} order={sorted} />
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
              {rowActions ? (
                <th scope="col" className="px-4 py-3 text-end font-semibold">
                  <span className="sr-only">{actionsLabel}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => {
              const href = rowHref?.(row);
              return (
                <tr key={rowKey(row)} className="hover:bg-subtle/60">
                  {columns.map((col, index) => (
                    <td
                      key={col.key}
                      className={cn(
                        'px-4 py-3 align-middle',
                        alignClass[col.align ?? 'start'],
                        col.hideBelow && hide[col.hideBelow],
                        col.className,
                      )}
                    >
                      {index === 0 && href ? (
                        <Link href={href} className="font-medium text-brand hover:underline">
                          {col.cell(row)}
                        </Link>
                      ) : (
                        col.cell(row)
                      )}
                    </td>
                  ))}
                  {rowActions ? (
                    <td className="px-4 py-3 text-end align-middle">{rowActions(row)}</td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pagination ? (
        <div className="border-t border-line px-3">
          <Pagination {...pagination} />
        </div>
      ) : null}
    </div>
  );
}
