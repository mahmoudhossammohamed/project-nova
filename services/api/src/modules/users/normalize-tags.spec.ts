import { normalizeTags } from './me.service';

describe('normalizeTags', () => {
  it('trims, collapses whitespace, drops empties and de-duplicates case-insensitively', () => {
    expect(
      normalizeTags(['  Flutter ', 'flutter', 'Node   JS', '', '   ', 'node js', 'Rust']),
    ).toEqual(['Flutter', 'Node JS', 'Rust']);
  });

  it('keeps the first spelling and the original order', () => {
    expect(normalizeTags(['b', 'A', 'a', 'B'])).toEqual(['b', 'A']);
  });
});
