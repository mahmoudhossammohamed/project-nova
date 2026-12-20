import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AdminPageQueryDto, CursorPageQueryDto } from './dto/page-query.dto';

async function check<T extends object>(cls: new () => T, plain: Record<string, unknown>) {
  const dto = plainToInstance(cls, plain);
  return { dto, errors: (await validate(dto)).map((e) => e.property) };
}

describe('CursorPageQueryDto', () => {
  it('defaults the limit to 20 and coerces query-string numbers', async () => {
    expect((await check(CursorPageQueryDto, {})).dto.limit).toBe(20);
    expect((await check(CursorPageQueryDto, { limit: '35' })).dto.limit).toBe(35);
  });

  it.each(['0', '51', '-1', 'abc', '1.5'])('rejects limit=%s', async (limit) => {
    expect((await check(CursorPageQueryDto, { limit })).errors).toContain('limit');
  });

  it('bounds the cursor length', async () => {
    expect((await check(CursorPageQueryDto, { cursor: 'x'.repeat(513) })).errors).toContain(
      'cursor',
    );
  });
});

describe('AdminPageQueryDto', () => {
  it('has sane defaults and trims q', async () => {
    const { dto, errors } = await check(AdminPageQueryDto, { q: '  ada  ' });
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({ page: 1, pageSize: 20, order: 'desc', q: 'ada' });
  });

  it('caps pageSize at 100 and validates order', async () => {
    expect((await check(AdminPageQueryDto, { pageSize: '101' })).errors).toContain('pageSize');
    expect((await check(AdminPageQueryDto, { pageSize: '100' })).errors).toEqual([]);
    expect((await check(AdminPageQueryDto, { order: 'sideways' })).errors).toContain('order');
    expect((await check(AdminPageQueryDto, { page: '0' })).errors).toContain('page');
  });
});
