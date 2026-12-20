import { extractMentions, MAX_MENTIONS } from './mentions';

describe('extractMentions', () => {
  it('extracts distinct lower-case usernames in order', () => {
    expect(extractMentions('hi @Alice and @bob.smith, @alice again')).toEqual([
      'alice',
      'bob.smith',
    ]);
  });

  it('ignores e-mail addresses, too-short names and trailing punctuation', () => {
    expect(extractMentions('mail me at x@example.com or @ab or @carol.')).toEqual(['carol']);
  });

  it('caps the number of mentions', () => {
    const text = Array.from({ length: 30 }, (_, i) => `@user${i}`).join(' ');
    expect(extractMentions(text)).toHaveLength(MAX_MENTIONS);
  });
});
