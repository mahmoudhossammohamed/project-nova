import { PAGINATION } from '@nova/shared-contracts';
import { ApiException } from '../errors/api-exception';
import { adminPageArgs, resolveSort, toAdminPage } from './admin-page';
import { encodeKeysetCursor } from './cursor';
import { clampLimit, keysetQuery, paginateKeyset, toCursorPage } from './keyset';

interface Row {
  id: string;
  createdAt: Date;
}

const rows = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `id${String(count - i).padStart(3, '0')}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, count - i)),
  }));

describe('clampLimit', () => {
  it('defaults, clamps and truncates', () => {
    expect(clampLimit(undefined)).toBe(PAGINATION.defaultLimit);
    expect(clampLimit(null)).toBe(PAGINATION.defaultLimit);
    expect(clampLimit(NaN)).toBe(PAGINATION.defaultLimit);
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(-3)).toBe(1);
    expect(clampLimit(10_000)).toBe(PAGINATION.maxLimit);
    expect(clampLimit(7.9)).toBe(7);
  });
});

describe('keysetQuery', () => {
  const time = new Date('2026-03-01T10:00:00.000Z');
  const cursor = encodeKeysetCursor({ time, id: 'abc' });

  it('has no condition on the first page and fetches one look-ahead row', () => {
    const q = keysetQuery({ limit: 5 });
    expect(q.where).toEqual({});
    expect(q.take).toBe(6);
    expect(q.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('seeks strictly after the cursor position (desc)', () => {
    expect(keysetQuery({ cursor }).where).toEqual({
      OR: [{ createdAt: { lt: time } }, { createdAt: time, id: { lt: 'abc' } }],
    });
  });

  it('supports ascending order and custom fields', () => {
    const q = keysetQuery({ cursor, order: 'asc', timeField: 'followedAt', idField: 'followerId' });
    expect(q.orderBy).toEqual([{ followedAt: 'asc' }, { followerId: 'asc' }]);
    expect(q.where).toEqual({
      OR: [{ followedAt: { gt: time } }, { followedAt: time, followerId: { gt: 'abc' } }],
    });
  });

  it('rejects a tampered cursor with 400', () => {
    expect(() => keysetQuery({ cursor: 'garbage!!' })).toThrow(ApiException);
  });
});

describe('toCursorPage / paginateKeyset', () => {
  const position = (r: Row) => ({ time: r.createdAt, id: r.id });

  it('returns nextCursor = null on the last page', () => {
    const page = toCursorPage(rows(3), { limit: 5 }, position);
    expect(page.items).toHaveLength(3);
    expect(page.nextCursor).toBeNull();
  });

  it('trims the look-ahead row and points the cursor at the last returned row', async () => {
    const all = rows(11);
    const page = await paginateKeyset<Row>(
      { limit: 10 },
      async (q) => all.slice(0, q.take),
      position,
    );
    expect(page.items).toHaveLength(10);
    expect(page.nextCursor).toBe(encodeKeysetCursor(position(all[9] as Row)));
  });

  it('is empty-safe and maps items', () => {
    expect(toCursorPage([], { limit: 5 }, position)).toEqual({ items: [], nextCursor: null });
    expect(toCursorPage(rows(2), { limit: 5 }, position, (r) => r.id).items).toEqual([
      'id002',
      'id001',
    ]);
  });

  it('walks a dataset page by page without gaps or duplicates', async () => {
    const all = rows(25);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const page = await paginateKeyset<Row>(
        { limit: 10, cursor },
        async (q) => {
          const start = cursor
            ? all.findIndex((r) => encodeKeysetCursor(position(r)) === cursor) + 1
            : 0;
          return all.slice(start, start + q.take);
        },
        position,
      );
      seen.push(...page.items.map((r) => r.id));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect(seen).toEqual(all.map((r) => r.id));
  });
});

describe('admin pagination helpers', () => {
  it('computes skip/take with clamping', () => {
    expect(adminPageArgs({})).toMatchObject({ skip: 0, take: PAGINATION.defaultLimit, page: 1 });
    expect(adminPageArgs({ page: 3, pageSize: 25 })).toMatchObject({ skip: 50, take: 25 });
    expect(adminPageArgs({ page: -4, pageSize: 100_000 })).toMatchObject({
      page: 1,
      pageSize: PAGINATION.adminMaxPageSize,
    });
  });

  it('builds the AdminPage envelope', () => {
    expect(toAdminPage(['a'], 41, 2, 20)).toEqual({
      items: ['a'],
      page: 2,
      pageSize: 20,
      total: 41,
      totalPages: 3,
    });
    expect(toAdminPage([], 0, 1, 20).totalPages).toBe(0);
  });

  it('only sorts by allow-listed columns and always adds an id tie-breaker', () => {
    const allowed = ['createdAt', 'username'] as const;
    expect(resolveSort('username', 'asc', allowed, 'createdAt')).toEqual([
      { username: 'asc' },
      { id: 'asc' },
    ]);
    expect(resolveSort('passwordHash', 'asc', allowed, 'createdAt')).toEqual([
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
    expect(resolveSort(undefined, undefined, allowed, 'createdAt')[0]).toEqual({
      createdAt: 'desc',
    });
  });
});
