import type { Query } from '../api/query';

export type SearchParams = Record<string, string | string[] | undefined>;

export const PAGE_SIZES = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export interface ListSpec {
  /** Query keys (besides paging/search/sort) this list understands. */
  filters?: readonly string[];
  /** Columns the API can sort by; anything else is ignored. */
  sorts?: readonly string[];
  defaultSort?: string;
  defaultOrder?: 'asc' | 'desc';
  defaultPageSize?: number;
  searchable?: boolean;
}

export interface ListParams {
  page: number;
  pageSize: number;
  q: string;
  sort: string | undefined;
  order: 'asc' | 'desc';
  filters: Record<string, string>;
}

const first = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

function positiveInt(
  raw: string | undefined,
  fallback: number,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

/** Normalises untrusted URL search params into list state (unknown keys and bad values are dropped). */
export function parseListParams(sp: SearchParams, spec: ListSpec = {}): ListParams {
  const sorts = spec.sorts ?? [];
  const requestedSort = first(sp.sort);
  const sort = requestedSort && sorts.includes(requestedSort) ? requestedSort : spec.defaultSort;
  const requestedOrder = first(sp.order);
  const order =
    requestedOrder === 'asc' || requestedOrder === 'desc'
      ? requestedOrder
      : (spec.defaultOrder ?? 'desc');

  const filters: Record<string, string> = {};
  for (const key of spec.filters ?? []) {
    const value = first(sp[key])?.trim();
    if (value) filters[key] = value.slice(0, 200);
  }

  return {
    page: positiveInt(first(sp.page), 1, 100_000),
    pageSize: positiveInt(
      first(sp.pageSize),
      spec.defaultPageSize ?? DEFAULT_PAGE_SIZE,
      MAX_PAGE_SIZE,
    ),
    q: spec.searchable === false ? '' : (first(sp.q)?.trim().slice(0, 100) ?? ''),
    sort,
    order,
    filters,
  };
}

/** Query string object for the API (`page, pageSize, q, sort, order` + filters). */
export function toApiQuery(params: ListParams): Query {
  return {
    page: params.page,
    pageSize: params.pageSize,
    q: params.q || undefined,
    sort: params.sort,
    order: params.sort ? params.order : undefined,
    ...params.filters,
  };
}

export type UrlPatch = Record<string, string | number | null | undefined>;

/**
 * Builds a link to `pathname` from the current params and a patch. Changing anything except `page`
 * resets to page 1; empty values are removed to keep URLs short.
 */
export function buildHref(pathname: string, current: SearchParams, patch: UrlPatch): string {
  const next = new URLSearchParams();
  for (const [key, value] of Object.entries(current)) {
    const v = first(value);
    if (v) next.set(key, v);
  }
  let resetPage = false;
  for (const [key, value] of Object.entries(patch)) {
    if (key !== 'page') resetPage = true;
    if (value === null || value === undefined || value === '') next.delete(key);
    else next.set(key, String(value));
  }
  if (resetPage && !('page' in patch)) next.delete('page');
  if (next.get('page') === '1') next.delete('page');
  const qs = next.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/** Next sort state for a header click: asc → desc → default. */
export function nextSort(
  current: { sort: string | undefined; order: 'asc' | 'desc' },
  column: string,
): { sort: string; order: 'asc' | 'desc' } {
  if (current.sort === column) {
    return { sort: column, order: current.order === 'asc' ? 'desc' : 'asc' };
  }
  return { sort: column, order: 'asc' };
}

/** Converts Next's `searchParams` object into a plain record (for Suspense keys and link building). */
export function plainParams(sp: SearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) {
    const s = first(v);
    if (s) out[k] = s;
  }
  return out;
}
