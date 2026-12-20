// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseRange } from '../date-range';
import { toApiQuery, buildHref, nextSort, parseListParams, plainParams } from './params';

const SPEC = {
  filters: ['status', 'role'],
  sorts: ['createdAt', 'username'],
  defaultSort: 'createdAt',
  defaultOrder: 'desc' as const,
};

describe('parseListParams', () => {
  it('applies defaults', () => {
    expect(parseListParams({}, SPEC)).toEqual({
      page: 1,
      pageSize: 20,
      q: '',
      sort: 'createdAt',
      order: 'desc',
      filters: {},
    });
  });

  it('reads valid state from the URL', () => {
    const p = parseListParams(
      {
        page: '3',
        pageSize: '50',
        q: '  jane ',
        sort: 'username',
        order: 'asc',
        status: 'ACTIVE',
        role: 'ADMIN',
      },
      SPEC,
    );
    expect(p).toMatchObject({
      page: 3,
      pageSize: 50,
      q: 'jane',
      sort: 'username',
      order: 'asc',
      filters: { status: 'ACTIVE', role: 'ADMIN' },
    });
  });

  it('drops hostile or invalid values', () => {
    const p = parseListParams(
      {
        page: '-1',
        pageSize: '100000',
        sort: 'passwordHash',
        order: 'sideways',
        unknown: 'x',
        status: ' ',
      },
      SPEC,
    );
    expect(p.page).toBe(1);
    expect(p.pageSize).toBe(100);
    expect(p.sort).toBe('createdAt');
    expect(p.order).toBe('desc');
    expect(p.filters).toEqual({});
  });

  it('uses the first value of repeated params and can disable search', () => {
    expect(parseListParams({ page: ['2', '9'], q: 'x' }, { searchable: false })).toMatchObject({
      page: 2,
      q: '',
    });
  });

  it('truncates very long input', () => {
    expect(parseListParams({ q: 'a'.repeat(500) }).q).toHaveLength(100);
    expect(parseListParams({ status: 'a'.repeat(500) }, SPEC).filters.status).toHaveLength(200);
  });
});

describe('toApiQuery', () => {
  it('maps list state to API query params, omitting empties', () => {
    const q = toApiQuery(parseListParams({ q: 'abc', status: 'BANNED' }, SPEC));
    expect(q).toEqual({
      page: 1,
      pageSize: 20,
      q: 'abc',
      sort: 'createdAt',
      order: 'desc',
      status: 'BANNED',
    });
    const bare = toApiQuery(parseListParams({}, {}));
    expect(bare.sort).toBeUndefined();
    expect(bare.order).toBeUndefined();
    expect(bare.q).toBeUndefined();
  });
});

describe('buildHref', () => {
  it('merges a patch into the current params', () => {
    expect(buildHref('/users', { q: 'a', page: '4' }, { page: 5 })).toBe('/users?q=a&page=5');
  });

  it('resets to page 1 when filters change and drops empty values', () => {
    expect(buildHref('/users', { q: 'a', page: '4', status: 'ACTIVE' }, { status: 'BANNED' })).toBe(
      '/users?q=a&status=BANNED',
    );
    expect(buildHref('/users', { q: 'a', status: 'ACTIVE' }, { status: null })).toBe('/users?q=a');
    expect(buildHref('/users', { q: 'a' }, { q: '' })).toBe('/users');
  });

  it('omits page=1', () => {
    expect(buildHref('/users', { page: '2' }, { page: 1 })).toBe('/users');
  });
});

describe('nextSort / plainParams', () => {
  it('toggles the sort order and starts ascending on a new column', () => {
    expect(nextSort({ sort: 'username', order: 'asc' }, 'username')).toEqual({
      sort: 'username',
      order: 'desc',
    });
    expect(nextSort({ sort: 'username', order: 'desc' }, 'username')).toEqual({
      sort: 'username',
      order: 'asc',
    });
    expect(nextSort({ sort: 'username', order: 'desc' }, 'createdAt')).toEqual({
      sort: 'createdAt',
      order: 'asc',
    });
  });

  it('flattens search params', () => {
    expect(plainParams({ a: ['1', '2'], b: undefined, c: '', d: 'x' })).toEqual({ a: '1', d: 'x' });
  });
});

describe('parseRange', () => {
  const now = new Date('2025-03-10T15:00:00Z');
  it('computes an inclusive UTC window', () => {
    expect(parseRange({ range: '7' }, now)).toEqual({
      days: 7,
      from: '2025-03-04',
      to: '2025-03-10',
      interval: 'day',
    });
  });
  it('defaults to 30 days and uses weekly buckets for long ranges', () => {
    expect(parseRange({ range: '5' }, now).days).toBe(30);
    expect(parseRange({}, now)).toMatchObject({ days: 30, from: '2025-02-09' });
    expect(parseRange({ range: '90' }, now).interval).toBe('week');
  });
});
