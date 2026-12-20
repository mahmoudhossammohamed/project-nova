import { escapeHtml, renderSharePage, safeHttpUrl } from './share-html';

const base = {
  title: 'T',
  description: 'D',
  url: 'https://app.test/v/1',
  deepLink: 'nova://v/1',
  imageUrl: null,
  type: 'video' as const,
  generic: false,
  androidStoreUrl: null,
  iosStoreUrl: null,
};

describe('share html', () => {
  it('escapes every interpolated value', () => {
    const evil = `"><script>alert(1)</script>'&\``;
    const html = renderSharePage({
      ...base,
      title: evil,
      description: evil,
      url: evil,
      deepLink: evil,
      imageUrl: 'https://cdn.test/a.png?x="><b>',
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('"><b>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('only renders http(s) URLs into attributes', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('not a url')).toBeNull();
    expect(safeHttpUrl('https://x.test/a')).toBe('https://x.test/a');
    const html = renderSharePage({
      ...base,
      imageUrl: 'javascript:alert(1)',
      androidStoreUrl: 'data:text/html,x',
    });
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text');
    expect(escapeHtml('<')).toBe('&lt;');
  });

  it('marks generic pages noindex and shows store links only when configured', () => {
    expect(renderSharePage({ ...base, generic: true })).toContain('noindex');
    expect(renderSharePage(base)).not.toContain('noindex');
    expect(renderSharePage(base)).not.toContain('class="store"');
    expect(renderSharePage({ ...base, iosStoreUrl: 'https://apps.apple.com/app/id1' })).toContain(
      'apps.apple.com',
    );
  });
});
