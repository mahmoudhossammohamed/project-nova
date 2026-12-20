import { createHmac } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { ProcessingStatus, StoryMediaType } from '../src/generated/prisma/client';
import { as, createComment, createVideo } from './helpers/b4';
import { auth, createLoggedInUser } from './helpers/factories';
import { connectRefused, listen } from './helpers/realtime';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Regression tests for docs/architecture/SECURITY_REVIEW.md. */
describe('Security regressions (e2e)', () => {
  let ctx: TestApp;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  const mk = (options: Parameters<typeof createLoggedInUser>[1] = {}) =>
    createLoggedInUser(ctx, options);
  const denied = (status: number) => expect([403, 404]).toContain(status);

  describe('JWT validation', () => {
    const sign = (
      claims: object,
      header: object = { alg: 'HS256', typ: 'JWT' },
      secret?: string,
    ) => {
      const head = b64(header);
      const body = b64(claims);
      const sig = createHmac('sha256', secret ?? process.env.JWT_ACCESS_SECRET!)
        .update(`${head}.${body}`)
        .digest('base64url');
      return `${head}.${body}.${secret === '' ? '' : sig}`;
    };
    const probe = (token: string) =>
      ctx.http.get(`${API}/me`).set('Authorization', `Bearer ${token}`);

    it('accepts the genuine token and rejects wrong issuer, wrong audience and missing claims', async () => {
      const user = await mk();
      await probe(user.accessToken).expect(200);
      const exp = Math.floor(Date.now() / 1000) + 600;
      const good = {
        sub: user.user.id,
        sid: randomUUID(),
        exp,
        iss: 'nova-api',
        aud: 'nova-clients',
      };
      expect((await probe(sign({ ...good, iss: 'evil' }))).status).toBe(401);
      expect((await probe(sign({ ...good, aud: 'other' }))).status).toBe(401);
      const { aud: _aud, ...noAudience } = good;
      expect((await probe(sign(noAudience))).status).toBe(401);
    });

    it('rejects alg=none, algorithm confusion and tampered signatures', async () => {
      const user = await mk();
      const claims = {
        sub: user.user.id,
        sid: randomUUID(),
        exp: Math.floor(Date.now() / 1000) + 600,
        iss: 'nova-api',
        aud: 'nova-clients',
      };
      expect((await probe(`${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`)).status).toBe(401);
      expect((await probe(sign(claims, { alg: 'HS512', typ: 'JWT' }))).status).toBe(401);
      expect((await probe(sign(claims, undefined, 'a-different-secret'))).status).toBe(401);
      const [h, p, s] = user.accessToken.split('.');
      const forged = b64({
        ...JSON.parse(Buffer.from(p!, 'base64url').toString()),
        role: 'SUPER_ADMIN',
      });
      expect((await probe(`${h}.${forged}.${s}`)).status).toBe(401);
    });
  });

  describe('transport hardening', () => {
    it('sends security headers and hides the framework', async () => {
      const res = await ctx.http.get(`${API}/config`).expect(200);
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-security-policy']).toContain("default-src 'none'");
      expect(res.headers['strict-transport-security']).toBeDefined();
    });

    it('only reflects allow-listed CORS origins', async () => {
      const ok = await ctx.http
        .options(`${API}/config`)
        .set('Origin', 'http://allowed.test')
        .set('Access-Control-Request-Method', 'GET');
      expect(ok.headers['access-control-allow-origin']).toBe('http://allowed.test');
      const bad = await ctx.http.get(`${API}/config`).set('Origin', 'http://evil.test');
      expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('rejects oversized JSON bodies with 413', async () => {
      const res = await ctx.http
        .post(`${API}/auth/login`)
        .send({ email: 'a@b.co', password: 'x'.repeat(2 * 1024 * 1024) });
      expect(res.status).toBe(413);
    });
  });

  describe('mass assignment / input validation', () => {
    it('rejects unknown properties instead of writing them', async () => {
      const user = await mk();
      const res = await as(ctx, user).patch('/me/profile', {
        displayName: 'Ok',
        videosCount: 99,
        role: 'ADMIN',
      });
      expect(res.status).toBe(400);
      const register = await ctx.http.post(`${API}/auth/register`).send({
        email: 'x@example.com',
        username: 'xuser1',
        password: 'Str0ng!Passw0rd',
        displayName: 'X',
        role: 'SUPER_ADMIN',
      });
      expect(register.status).toBe(400);
    });

    it('rejects malformed ids and long search input without server errors', async () => {
      const user = await mk();
      expect((await as(ctx, user).get('/videos/not-a-uuid')).status).toBe(400);
      const res = await as(ctx, user).get(`/search?q=${'a'.repeat(5000)}&type=users`);
      expect(res.status).toBeLessThan(500);
      expect(
        (await as(ctx, user).get(`/search?q=${encodeURIComponent('%\'"\\_;--')}`)).status,
      ).toBeLessThan(500);
    });
  });

  describe('IDOR: acting on resources owned by someone else', () => {
    it('videos', async () => {
      const owner = await mk();
      const other = await mk();
      const video = await createVideo(ctx, owner.user.id);
      const draft = await createVideo(ctx, owner.user.id, { published: false });
      for (const res of [
        await as(ctx, other).patch(`/videos/${video.id}`, { caption: 'hijacked' }),
        await as(ctx, other).delete(`/videos/${video.id}`),
        await as(ctx, other).post(`/videos/${video.id}/unpublish`),
        await as(ctx, other).post(`/videos/${draft.id}/publish`),
        await as(ctx, other).post(`/videos/${draft.id}/upload-url`, {
          fileName: 'a.mp4',
          mimeType: 'video/mp4',
          sizeBytes: 10,
        }),
        await as(ctx, other).post(`/videos/${draft.id}/upload-complete`),
        await as(ctx, other).get(`/videos/${draft.id}/status`),
        await as(ctx, other).get(`/videos/${draft.id}`),
        await as(ctx, other).get(`/analytics/videos/${video.id}`),
      ]) {
        denied(res.status);
      }
      const after = await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } });
      expect(after).toMatchObject({ caption: video.caption, deletedAt: null });
      expect(
        (await ctx.prisma.video.findUniqueOrThrow({ where: { id: draft.id } })).publishedAt,
      ).toBeNull();
    });

    it('comments and projects', async () => {
      const owner = await mk();
      const other = await mk();
      const video = await createVideo(ctx, owner.user.id);
      const comment = await createComment(ctx, video.id, owner.user.id);
      denied((await as(ctx, other).delete(`/comments/${comment.id}`)).status);
      expect(await ctx.prisma.comment.count({ where: { id: comment.id, deletedAt: null } })).toBe(
        1,
      );

      const project = await ctx.prisma.project.create({
        data: { ownerId: owner.user.id, name: 'Mine' },
      });
      denied((await as(ctx, other).patch(`/projects/${project.id}`, { name: 'Taken' })).status);
      denied((await as(ctx, other).delete(`/projects/${project.id}`)).status);
      expect((await ctx.prisma.project.findUniqueOrThrow({ where: { id: project.id } })).name).toBe(
        'Mine',
      );
    });

    it('uploads, stories and sessions', async () => {
      const owner = await mk();
      const other = await mk();
      const created = await as(ctx, owner)
        .post('/uploads', { purpose: 'AVATAR', mimeType: 'image/png', sizeBytes: 100 })
        .expect(201);
      const uploadId = (created.body.uploadId ?? created.body.id) as string;
      denied((await as(ctx, other).post(`/uploads/${uploadId}/complete`)).status);
      denied((await as(ctx, other).delete(`/uploads/${uploadId}`)).status);

      const story = await ctx.prisma.story.create({
        data: {
          authorId: owner.user.id,
          mediaType: StoryMediaType.IMAGE,
          mediaKey: 'stories/x.jpg',
          processingStatus: ProcessingStatus.READY,
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      });
      denied((await as(ctx, other).delete(`/stories/${story.id}`)).status);
      denied((await as(ctx, other).get(`/stories/${story.id}/viewers`)).status);

      const sessions = (await as(ctx, owner).get('/auth/sessions').expect(200)).body as Array<{
        id: string;
      }>;
      denied((await as(ctx, other).delete(`/auth/sessions/${sessions[0]!.id}`)).status);
      expect((await as(ctx, owner).get('/auth/sessions').expect(200)).body).toHaveLength(
        sessions.length,
      );
    });

    it('conversations and messages', async () => {
      const a = await mk();
      const b = await mk();
      const outsider = await mk();
      const conv = (await as(ctx, a).post('/conversations', { userId: b.user.id }).expect(201))
        .body;
      const sent = await as(ctx, a)
        .post(`/conversations/${conv.id}/messages`, {
          clientMessageId: randomUUID(),
          type: 'TEXT',
          body: 'secret',
        })
        .expect(201);
      for (const res of [
        await as(ctx, outsider).get(`/conversations/${conv.id}`),
        await as(ctx, outsider).get(`/conversations/${conv.id}/messages`),
        await as(ctx, outsider).post(`/conversations/${conv.id}/read`),
        await as(ctx, outsider).delete(`/conversations/${conv.id}`),
        await as(ctx, outsider).post(`/conversations/${conv.id}/messages`, {
          clientMessageId: randomUUID(),
          type: 'TEXT',
          body: 'hi',
        }),
        await as(ctx, outsider).delete(`/messages/${sent.body.id ?? sent.body.message?.id}`),
        await as(ctx, b).delete(
          `/messages/${sent.body.id ?? sent.body.message?.id}?scope=everyone`,
        ),
      ]) {
        denied(res.status);
      }
      const unread = await as(ctx, outsider).get('/conversations').expect(200);
      expect(unread.body.items).toHaveLength(0);
    });
  });

  describe('private media', () => {
    it('never serves chat/verification objects or video sources without a valid token', async () => {
      for (const key of [
        'chat/1/a.png',
        'verification/u/id.jpg',
        `videos/${randomUUID()}/source.mp4`,
      ]) {
        const anonymous = await ctx.http.get(`${API}/media/${key}`);
        expect(anonymous.status).toBe(403);
        const forged = await ctx.http.get(`${API}/media/${key}?exp=9999999999&sig=deadbeef`);
        expect(forged.status).toBe(403);
      }
    });

    it('rejects path traversal in storage keys', async () => {
      const res = await ctx.http.get(`${API}/media/..%2f..%2fetc%2fpasswd`);
      expect([400, 403, 404]).toContain(res.status);
      const put = await ctx.http
        .put(`${API}/storage/local/..%2fescape?exp=1&max=1&sig=x`)
        .send('x');
      expect([400, 403, 404]).toContain(put.status);
    });
  });

  describe('WebSocket', () => {
    it('refuses unauthenticated, malformed and forged tokens', async () => {
      const url = await listen(ctx);
      for (const token of [
        undefined,
        '',
        'garbage',
        `${b64({ alg: 'none' })}.${b64({ sub: 'x' })}.`,
      ]) {
        expect(await connectRefused(url, token)).toBeTruthy();
      }
    });
  });

  describe('rate limits', () => {
    it('limits abuse reports per user', async () => {
      const limited = await createTestApp({
        env: { THROTTLE_REPORT_LIMIT: '2', THROTTLE_REPORT_TTL_SECONDS: '60' },
      });
      try {
        await resetDb(limited);
        const reporter = await createLoggedInUser(limited);
        const owner = await createLoggedInUser(limited);
        const videos = [
          await createVideo(limited, owner.user.id),
          await createVideo(limited, owner.user.id),
          await createVideo(limited, owner.user.id),
        ];
        const statuses: number[] = [];
        for (const v of videos) {
          statuses.push(
            (
              await auth(
                limited.http.post(`${API}/videos/${v.id}/report`).send({ reason: 'SPAM' }),
                reporter.accessToken,
              )
            ).status,
          );
        }
        expect(statuses.slice(0, 2).every((s) => s < 300)).toBe(true);
        expect(statuses).toEqual([201, 201, 429]);
      } finally {
        await limited.close();
      }
    });
  });
});
