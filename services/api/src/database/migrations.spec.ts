import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS = join(__dirname, '../../prisma/migrations');

describe('prisma migrations', () => {
  // Two branches can create migrations with the same timestamp; their order would then depend on the
  // folder names instead of on which one was merged later.
  it('have unique timestamps', () => {
    const timestamps = readdirSync(MIGRATIONS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name.split('_')[0]);
    expect(timestamps).toEqual([...new Set(timestamps)]);
  });
});
