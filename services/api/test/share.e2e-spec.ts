import { randomUUID } from 'node:crypto';
import { createUser } from './helpers/factories';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

describe('Share (e2e)', () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp({
      env: {
        ANDROID_APP_ID: 'com.nova.app',
        ANDROID_SHA256_CERT_FINGERPRINTS: 'AA:BB:CC,DD:EE:FF',
        IOS_TEAM_ID: 'TEAM123456',
        IOS_BUNDLE_ID: 'com.nova.app',
        ANDROID_STORE_URL: 'https://play.google.com/store/apps/details?id=com.nova.app',
        IOS_STORE_URL: 'https://apps.apple.com/app/id123',
      },
    });
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
  });

  const video = (authorId: string, extra: Record<string, unknown> = {}) =>
    ctx.prisma.video.create({
      data: {
        authorId,
        caption: 'Top secret caption',
        processingStatus: 'READY',
        publishedAt: new Date(),
        ...extra,
      },
    });

  it('serves escaped OpenGraph/Twitter pages unprefixed, with their own CSP', async () => {
    const evil = `<script>alert(1)</script>"'&`;
    const { user } = await createUser(ctx, { username: 'ada', displayName: evil, bio: evil });
    const res = await ctx.http.get('/u/ADA').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).toContain('style-src');
    expect(res.text).not.toContain('<script>');
    expect(res.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(res.text).toContain('property="og:title"');
    expect(res.text).toContain('name="twitter:card"');
    expect(res.text).toContain('href="http://app.test/u/ada"');
    expect(res.text).toContain('href="nova://u/ada"');
    expect(res.text).toContain('play.google.com');
    expect(res.text).toContain('apps.apple.com');
    expect(res.text).not.toContain('noindex');
    expect(user.id).toBeDefined();
    await ctx.http.get('/api/v1/u/ada').expect(404);
  });

  it('describes public videos and projects, and falls back to a generic page for everything else', async () => {
    const author = await createUser(ctx, { username: 'maker', displayName: 'Maker' });
    const closed = await createUser(ctx, { username: 'closed', isPrivate: true });
    const pub = await video(author.user.id, { caption: 'Hello world', visibility: 'PUBLIC' });
    const hidden = [
      await video(author.user.id, { visibility: 'PRIVATE' }),
      await video(author.user.id, { visibility: 'FOLLOWERS' }),
      await video(author.user.id, { moderationStatus: 'REMOVED' }),
      await video(author.user.id, { deletedAt: new Date() }),
      await video(author.user.id, { publishedAt: null }),
      await video(closed.user.id, { visibility: 'PUBLIC' }),
    ];
    const meta = await ctx.http.get(`/api/v1/share/video/${pub.id}`).expect(200);
    expect(meta.body).toMatchObject({
      type: 'video',
      url: `http://app.test/v/${pub.id}`,
      deepLink: `nova://v/${pub.id}`,
      title: 'Hello world',
      imageUrl: null,
    });
    expect((await ctx.http.get(`/v/${pub.id}`).expect(200)).text).toContain('Hello world');

    for (const v of hidden) {
      const api = await ctx.http.get(`/api/v1/share/video/${v.id}`).expect(200);
      expect(api.body.title).toBe('NOVA');
      const page = await ctx.http.get(`/v/${v.id}`).expect(200);
      expect(page.text).not.toContain('Top secret caption');
      expect(page.text).toContain('noindex');
    }
    const missing = await ctx.http.get(`/v/${randomUUID()}`).expect(200);
    expect(missing.text).toContain('noindex');
    const closedUser = await ctx.http.get('/api/v1/share/user/closed').expect(200);
    expect(closedUser.body.title).toBe('NOVA');
    await ctx.http.get('/u/does.not.exist').expect(200);
    expect((await ctx.http.get('/v/not-a-uuid').expect(200)).text).toContain('noindex');

    const project = await ctx.prisma.project.create({
      data: { ownerId: author.user.id, name: 'Robot <b>arm</b>', description: 'Servo based' },
    });
    const secret = await ctx.prisma.project.create({
      data: { ownerId: author.user.id, name: 'Hidden', visibility: 'PRIVATE' },
    });
    const projectPage = await ctx.http.get(`/p/${project.id}`).expect(200);
    expect(projectPage.text).toContain('Robot &lt;b&gt;arm&lt;/b&gt;');
    expect(projectPage.text).not.toContain('<b>arm');
    expect((await ctx.http.get(`/api/v1/share/project/${secret.id}`)).body.title).toBe('NOVA');
  });

  it('generates the app-link association files from the environment', async () => {
    const assets = await ctx.http.get('/.well-known/assetlinks.json').expect(200);
    expect(assets.headers['content-type']).toMatch(/application\/json/);
    expect(assets.body).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.nova.app',
          sha256_cert_fingerprints: ['AA:BB:CC', 'DD:EE:FF'],
        },
      },
    ]);
    const aasa = await ctx.http.get('/.well-known/apple-app-site-association').expect(200);
    expect(aasa.headers['content-type']).toMatch(/application\/json/);
    expect(aasa.body.applinks.details[0]).toMatchObject({
      appID: 'TEAM123456.com.nova.app',
      paths: ['/u/*', '/v/*', '/p/*'],
    });
  });
});

describe('Share without mobile configuration (e2e)', () => {
  let ctx: TestApp;
  beforeAll(async () => {
    ctx = await createTestApp({
      env: {
        ANDROID_APP_ID: '',
        ANDROID_SHA256_CERT_FINGERPRINTS: '',
        IOS_TEAM_ID: '',
        IOS_BUNDLE_ID: '',
        ANDROID_STORE_URL: '',
        IOS_STORE_URL: '',
      },
    });
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('serves empty association files and no store links', async () => {
    expect((await ctx.http.get('/.well-known/assetlinks.json').expect(200)).body).toEqual([]);
    expect(
      (await ctx.http.get('/.well-known/apple-app-site-association').expect(200)).body,
    ).toEqual({ applinks: { apps: [], details: [] } });
    const page = await ctx.http.get('/u/nobody').expect(200);
    expect(page.text).not.toContain('class="store"');
  });
});
