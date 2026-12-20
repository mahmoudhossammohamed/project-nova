import { collectHashtags, extractHashtags, normalizeHashtag } from './hashtags';

describe('hashtags', () => {
  it('normalises case, #, and unicode', () => {
    expect(normalizeHashtag('#Flutter')).toBe('flutter');
    expect(normalizeHashtag('  ÉCOLE ')).toBe('école');
    expect(normalizeHashtag('bad tag')).toBeNull();
    expect(normalizeHashtag('')).toBeNull();
  });

  it('extracts tags from captions but not from urls or mid-word', () => {
    expect(extractHashtags('Hello #One #two, not a&#b nor http://x.y/#frag #One')).toEqual([
      'one',
      'two',
      'one',
    ]);
  });

  it('merges caption and explicit tags without duplicates, capped', () => {
    expect(collectHashtags('#a #b', ['B', '#c', 'bad tag'], 3)).toEqual(['a', 'b', 'c']);
    expect(collectHashtags('#a #b #c', ['d'], 2)).toEqual(['a', 'b']);
  });
});
