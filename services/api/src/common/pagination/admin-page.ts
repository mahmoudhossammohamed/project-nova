import type { AdminPage } from '@nova/shared-contracts';
import { PAGINATION } from '@nova/shared-contracts';
import type { SortOrder } from './keyset';

export interface AdminPageInput {
  page?: number;
  pageSize?: number;
  sort?: string;
  order?: SortOrder;
  q?: string;
}

/** `skip`/`take` for `findMany` from validated page query values. */
export function adminPageArgs(input: AdminPageInput): {
  skip: number;
  take: number;
  page: number;
  pageSize: number;
} {
  const pageSize = Math.min(
    Math.max(Math.trunc(input.pageSize ?? PAGINATION.defaultLimit), 1),
    PAGINATION.adminMaxPageSize,
  );
  const page = Math.max(Math.trunc(input.page ?? 1), 1);
  return { skip: (page - 1) * pageSize, take: pageSize, page, pageSize };
}

/** Builds the `{ items, page, pageSize, total, totalPages }` envelope. */
export function toAdminPage<T>(
  items: T[],
  total: number,
  page: number,
  pageSize: number,
): AdminPage<T> {
  return { items, page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}

/**
 * Safe `orderBy` for a user-supplied `sort` column: only columns in `allowed` are honoured, anything
 * else falls back to `fallback`. Always adds `id` as tie-breaker for stable pages.
 */
export function resolveSort<T extends string>(
  sort: string | undefined,
  order: SortOrder | undefined,
  allowed: readonly T[],
  fallback: T,
): Array<Record<string, SortOrder>> {
  const column = sort && (allowed as readonly string[]).includes(sort) ? sort : fallback;
  const direction = order ?? 'desc';
  return column === 'id' ? [{ id: direction }] : [{ [column]: direction }, { id: direction }];
}
