import type { Page } from '@nova/shared-contracts';
import { PAGINATION } from '@nova/shared-contracts';
import { decodeKeysetCursor, encodeKeysetCursor, type KeysetPosition } from './cursor';

export type SortOrder = 'asc' | 'desc';

export interface KeysetOptions {
  /** Opaque cursor from the previous page (invalid ⇒ `400 VALIDATION_FAILED`). */
  cursor?: string | null;
  /** Page size, clamped to `1..PAGINATION.maxLimit` (default `PAGINATION.defaultLimit`). */
  limit?: number;
  /** Sort direction of `(timeField, idField)`; default `desc` (newest first). */
  order?: SortOrder;
  /** Prisma field holding the sort timestamp (default `createdAt`). */
  timeField?: string;
  /** Prisma field used as tie-breaker (default `id`; use e.g. `followingId` for composite-key tables). */
  idField?: string;
}

/** Ready-to-use arguments for `findMany` (generics let callers pick the Prisma input types). */
export interface KeysetQuery<
  TWhere = Record<string, unknown>,
  TOrderBy = Record<string, SortOrder>,
> {
  /** `{}` on the first page. Combine with the base filter via `AND: [base, query.where]`. */
  where: TWhere;
  orderBy: TOrderBy[];
  /** `limit + 1` – the extra row tells whether another page exists. */
  take: number;
  limit: number;
}

export function clampLimit(limit: number | undefined | null): number {
  const n = Number.isFinite(limit) ? Math.trunc(limit as number) : PAGINATION.defaultLimit;
  return Math.min(Math.max(n, 1), PAGINATION.maxLimit);
}

/**
 * Keyset (a.k.a. seek) pagination over `(timeField, idField)` – stable under concurrent inserts and
 * O(log n) with an index on `(timeField, idField)`.
 *
 * ```ts
 * const q = keysetQuery<Prisma.CommentWhereInput, Prisma.CommentOrderByWithRelationInput>({ cursor, limit });
 * const rows = await prisma.comment.findMany({
 *   where: { AND: [baseWhere, q.where] }, orderBy: q.orderBy, take: q.take,
 * });
 * return toCursorPage(rows, q, (r) => ({ time: r.createdAt, id: r.id }));
 * ```
 */
export function keysetQuery<TWhere = Record<string, unknown>, TOrderBy = Record<string, SortOrder>>(
  options: KeysetOptions = {},
): KeysetQuery<TWhere, TOrderBy> {
  const order = options.order ?? 'desc';
  const timeField = options.timeField ?? 'createdAt';
  const idField = options.idField ?? 'id';
  const limit = clampLimit(options.limit);
  const operator = order === 'desc' ? 'lt' : 'gt';

  let where: Record<string, unknown> = {};
  if (options.cursor) {
    const { time, id } = decodeKeysetCursor(options.cursor);
    where = {
      OR: [
        { [timeField]: { [operator]: time } },
        { [timeField]: time, [idField]: { [operator]: id } },
      ],
    };
  }
  return {
    where: where as TWhere,
    orderBy: [{ [timeField]: order }, { [idField]: order }] as TOrderBy[],
    take: limit + 1,
    limit,
  };
}

/** Trims the look-ahead row and builds `{ items, nextCursor }` (contract §1). */
export function toCursorPage<Row, Item = Row>(
  rows: Row[],
  query: Pick<KeysetQuery, 'limit'>,
  position: (row: Row) => KeysetPosition,
  map?: (row: Row) => Item,
): Page<Item> {
  const hasMore = rows.length > query.limit;
  const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
  const last = pageRows[pageRows.length - 1];
  return {
    items: map ? pageRows.map(map) : (pageRows as unknown as Item[]),
    nextCursor: hasMore && last ? encodeKeysetCursor(position(last)) : null,
  };
}

/** One-call convenience wrapper around `keysetQuery` + `toCursorPage`. */
export async function paginateKeyset<
  Row,
  TWhere = Record<string, unknown>,
  TOrderBy = Record<string, SortOrder>,
>(
  options: KeysetOptions,
  fetch: (query: KeysetQuery<TWhere, TOrderBy>) => Promise<Row[]>,
  position: (row: Row) => KeysetPosition,
): Promise<Page<Row>> {
  const query = keysetQuery<TWhere, TOrderBy>(options);
  return toCursorPage(await fetch(query), query, position);
}
