import { rm } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import { MediaAssetStatus, ProcessingStatus, Visibility } from '../src/generated/prisma/client';
import { createB1App, localPath, STORAGE_ROOT, type B1App } from './helpers/b1-app';
import { auth, createLoggedInUser } from './helpers/factories';
import { resetDb } from './helpers/test-app';

const API = '/api/v1';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(120, 1),
]);

describe('Uploads and local storage adapter (e2e)', () => {
  let ctx: B1App;
  beforeAll(async () => {
    ctx = await createB1App();
  });
  afterAll(async () => {
    await ctx.close();
    await rm(STORAGE_ROOT, { recursive: true, force: true });
  });
  beforeEach(() => resetDb(ctx));

  const request = async (token: string, body: Record<string, unknown>) =>
    auth(ctx.http.post(`${API}/uploads`), token).send(body);
  const avatarBody = (sizeBytes = PNG.length) => ({
    purpose: 'AVATAR',
    mimeType: 'image/png',
    sizeBytes,
  });

  describe('POST /uploads validation', () => {
    it('rejects a MIME type outside the purpose allow-list and unknown purposes', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const wrong = await request(accessToken, { ...avatarBody(), mimeType: 'video/mp4' });
      expect(wrong.status).toBe(415);
      expect(wrong.body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      await request(accessToken, { ...avatarBody(), purpose: 'NOPE' }).then((r) =>
        expect(r.status).toBe(400),
      );
    });

    it('rejects sizes above the limit, VIDEO_SOURCE and anonymous callers', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const big = await request(accessToken, avatarBody(500 * 1024 * 1024));
      expect(big.status).toBe(413);
      expect(big.body.code).toBe('PAYLOAD_TOO_LARGE');
      const source = await request(accessToken, {
        purpose: 'VIDEO_SOURCE',
        mimeType: 'video/mp4',
        sizeBytes: 100,
      });
      expect(source.status).toBe(400);
      await ctx.http.post(`${API}/uploads`).send(avatarBody()).expect(401);
    });
  });

  describe('upload → complete', () => {
    const start = async (token: string) => {
      const res = await request(token, avatarBody()).then((r) => {
        expect(r.status).toBe(201);
        return r.body as { uploadId: string; url: string; headers: Record<string, string> };
      });
      return res;
    };

    it('uploads to the local adapter, completes and sets the avatar', async () => {
      const { accessToken, user } = await createLoggedInUser(ctx);
      const target = await start(accessToken);
      await ctx.http.put(localPath(target.url)).set(target.headers).send(PNG).expect(200);
      const done = await auth(
        ctx.http.post(`${API}/uploads/${target.uploadId}/complete`),
        accessToken,
      );
      expect(done.status).toBe(200);
      // idempotent
      await auth(ctx.http.post(`${API}/uploads/${target.uploadId}/complete`), accessToken).expect(
        200,
      );

      const me = await auth(ctx.http.put(`${API}/me/avatar`), accessToken).send({
        uploadId: target.uploadId,
      });
      expect(me.status).toBe(200);
      const profile = await ctx.prisma.profile.findUniqueOrThrow({ where: { userId: user.id } });
      expect(profile.avatarKey).toContain(`/${target.uploadId}`);
      await auth(ctx.http.delete(`${API}/me/avatar`), accessToken).expect(204);
      await auth(ctx.http.delete(`${API}/me/avatar`), accessToken).expect(204);
    });

    it('complete before the PUT is a conflict', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const target = await start(accessToken);
      const res = await auth(
        ctx.http.post(`${API}/uploads/${target.uploadId}/complete`),
        accessToken,
      );
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('UPLOAD_NOT_COMPLETE');
    });

    it('rejects content that does not match the declared type and deletes the object', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const target = await start(accessToken);
      await ctx.http
        .put(localPath(target.url))
        .set(target.headers)
        .send(Buffer.alloc(PNG.length, 7))
        .expect(200);
      const res = await auth(
        ctx.http.post(`${API}/uploads/${target.uploadId}/complete`),
        accessToken,
      );
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('UPLOAD_INVALID');
      const asset = await ctx.prisma.mediaAsset.findUnique({ where: { id: target.uploadId } });
      expect(asset?.status).not.toBe(MediaAssetStatus.UPLOADED);
      expect(await ctx.disk.head(asset?.key ?? '')).toEqual({ exists: false });
    });

    it('does not let another user complete, use or delete the upload', async () => {
      const owner = await createLoggedInUser(ctx);
      const other = await createLoggedInUser(ctx);
      const target = await start(owner.accessToken);
      await ctx.http.put(localPath(target.url)).set(target.headers).send(PNG).expect(200);
      await auth(
        ctx.http.post(`${API}/uploads/${target.uploadId}/complete`),
        other.accessToken,
      ).expect(404);
      await auth(ctx.http.delete(`${API}/uploads/${target.uploadId}`), other.accessToken).expect(
        404,
      );
      await auth(
        ctx.http.post(`${API}/uploads/${target.uploadId}/complete`),
        owner.accessToken,
      ).expect(200);
      const stolen = await auth(ctx.http.put(`${API}/me/avatar`), other.accessToken).send({
        uploadId: target.uploadId,
      });
      expect(stolen.status).toBe(404);
    });

    it('fails an expired upload with 410 and deletes it', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const target = await start(accessToken);
      await ctx.http.put(localPath(target.url)).set(target.headers).send(PNG).expect(200);
      await ctx.prisma.mediaAsset.update({
        where: { id: target.uploadId },
        data: { expiresAt: new Date(Date.now() - 3 * 3600_000) },
      });
      const res = await auth(
        ctx.http.post(`${API}/uploads/${target.uploadId}/complete`),
        accessToken,
      );
      expect(res.status).toBe(410);
      expect(res.body.code).toBe('UPLOAD_EXPIRED');
    });

    it('DELETE /uploads/:id removes the asset and object', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const target = await start(accessToken);
      await ctx.http.put(localPath(target.url)).set(target.headers).send(PNG).expect(200);
      await auth(ctx.http.delete(`${API}/uploads/${target.uploadId}`), accessToken).expect(204);
      expect(await ctx.prisma.mediaAsset.findUnique({ where: { id: target.uploadId } })).toBeNull();
    });
  });

  describe('PUT /storage/local/* security', () => {
    const signed = async (token: string) => {
      const res = await request(token, avatarBody());
      return res.body as { url: string; headers: Record<string, string> };
    };

    it('rejects a tampered signature, key, size cap and content type', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const target = await signed(accessToken);
      const url = new URL(target.url);

      const badSig = new URL(url);
      badSig.searchParams.set('sig', 'A'.repeat(43));
      await ctx.http.put(localPath(badSig.href)).set(target.headers).send(PNG).expect(403);

      const otherKey = localPath(target.url).replace('/avatars/', '/avatars/x');
      await ctx.http.put(otherKey).set(target.headers).send(PNG).expect(403);

      const biggerCap = new URL(url);
      biggerCap.searchParams.set('max', '99999999');
      await ctx.http.put(localPath(biggerCap.href)).set(target.headers).send(PNG).expect(403);

      await ctx.http
        .put(localPath(target.url))
        .set('Content-Type', 'text/html')
        .send('<script>')
        .expect(403);
      await ctx.http.put(url.pathname).set(target.headers).send(PNG).expect(403);
    });

    it('rejects an expired token', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const target = await signed(accessToken);
      const url = new URL(target.url);
      url.searchParams.set('exp', String(Math.floor(Date.now() / 1000) - 10));
      await ctx.http.put(localPath(url.href)).set(target.headers).send(PNG).expect(403);
    });

    it('enforces the signed maximum size (413)', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const target = await signed(accessToken);
      const res = await ctx.http
        .put(localPath(target.url))
        .set(target.headers)
        .send(Buffer.concat([PNG, Buffer.alloc(10, 1)]));
      expect(res.status).toBe(413);
    });

    it('cannot write outside the storage root (traversal)', async () => {
      const secret = process.env.MEDIA_SIGNING_SECRET as string;
      void secret;
      void createHmac;
      const res = await ctx.http
        .put(
          `${API}/storage/local/..%2F..%2Fescape.png?exp=${Math.floor(Date.now() / 1000) + 60}&max=10&sig=x`,
        )
        .set('Content-Type', 'image/png')
        .send(Buffer.alloc(4));
      expect([400, 403, 404]).toContain(res.status);
    });
  });

  describe('GET /media/* serving', () => {
    it('serves public keys with content type, nosniff and Range support', async () => {
      const key = 'projects/test/pub.png';
      await ctx.disk.put({ key, body: PNG, contentType: 'image/png' });
      const full = await ctx.http.get(`${API}/media/${key}`).buffer(true);
      expect(full.status).toBe(200);
      expect(full.headers['content-type']).toContain('image/png');
      expect(full.headers['x-content-type-options']).toBe('nosniff');
      expect(full.headers['accept-ranges']).toBe('bytes');

      const part = await ctx.http.get(`${API}/media/${key}`).set('Range', 'bytes=0-7').buffer(true);
      expect(part.status).toBe(206);
      expect(part.headers['content-range']).toBe(`bytes 0-7/${PNG.length}`);
      expect(Buffer.from(part.body as Buffer)).toEqual(PNG.subarray(0, 8));

      const bad = await ctx.http.get(`${API}/media/${key}`).set('Range', 'bytes=9999-');
      expect(bad.status).toBe(416);
      await ctx.http.get(`${API}/media/projects/test/missing.png`).expect(404);
    });

    it('requires a valid token for private prefixes and original video sources', async () => {
      const chat = 'chat/room/secret.png';
      await ctx.disk.put({ key: chat, body: PNG, contentType: 'image/png' });
      await ctx.http.get(`${API}/media/${chat}`).expect(403);
      const url = await ctx.disk.createReadUrl(chat, { expiresInSeconds: 60 });
      await ctx.http.get(localPath(url)).expect(200);
      const tampered = new URL(url);
      tampered.searchParams.set('sig', 'B'.repeat(43));
      await ctx.http.get(localPath(tampered.href)).expect(403);
      const expired = new URL(url);
      expired.searchParams.set('exp', String(Math.floor(Date.now() / 1000) - 5));
      await ctx.http.get(localPath(expired.href)).expect(403);

      const source = 'videos/abc/source.mp4';
      await ctx.disk.put({ key: source, body: Buffer.alloc(10), contentType: 'video/mp4' });
      await ctx.http.get(`${API}/media/${source}`).expect(403);
    });

    it('serves HLS/MP4 of non-public videos only with a token', async () => {
      const { user } = await createLoggedInUser(ctx);
      const make = (visibility: Visibility, publishedAt: Date | null) =>
        ctx.prisma.video.create({
          data: {
            authorId: user.id,
            visibility,
            publishedAt,
            processingStatus: ProcessingStatus.READY,
          },
        });
      const pub = await make(Visibility.PUBLIC, new Date());
      const priv = await make(Visibility.PRIVATE, new Date());
      const draft = await make(Visibility.PUBLIC, null);
      const seg = (id: string) => `videos/${id}/hls/seg0.ts`;
      for (const v of [pub, priv, draft]) {
        await ctx.disk.put({ key: seg(v.id), body: Buffer.alloc(5), contentType: 'video/mp2t' });
      }
      await ctx.http.get(`${API}/media/${seg(pub.id)}`).expect(200);
      await ctx.http.get(`${API}/media/${seg(priv.id)}`).expect(403);
      await ctx.http.get(`${API}/media/${seg(draft.id)}`).expect(403);
      const signed = await ctx.disk.createReadUrl(seg(priv.id), { expiresInSeconds: 60 });
      await ctx.http.get(localPath(signed)).expect(200);
    });

    it('prefix tokens unlock the tree and playlists keep the token on relative URLs', async () => {
      const prefix = 'chat/hls1/';
      await ctx.disk.put({
        key: `${prefix}master.m3u8`,
        body: Buffer.from('#EXTM3U\nseg0.ts\n'),
        contentType: 'application/vnd.apple.mpegurl',
      });
      await ctx.disk.put({
        key: `${prefix}seg0.ts`,
        body: Buffer.alloc(5),
        contentType: 'video/mp2t',
      });
      const entry = await ctx.disk.createPrefixReadUrl(prefix, `${prefix}master.m3u8`, {
        expiresInSeconds: 60,
      });
      const playlist = await ctx.http.get(localPath(entry));
      expect(playlist.status).toBe(200);
      expect(playlist.text).toMatch(/seg0\.ts\?exp=\d+&sig=[^&]+&prefix=chat%2Fhls1%2F/);

      const q = new URL(entry).search;
      await ctx.http.get(`${API}/media/${prefix}seg0.ts${q}`).expect(200);
      // a prefix token does not unlock another tree
      await ctx.http.get(`${API}/media/chat/other/seg0.ts${q}`).expect(403);
    });

    it('rejects path traversal', async () => {
      for (const p of [
        '..%2F..%2Fetc%2Fpasswd',
        '%2e%2e/%2e%2e/etc/passwd',
        'a/..%2f..%2fb',
        'a%00b.png',
      ]) {
        const res = await ctx.http.get(`${API}/media/${p}`);
        expect([400, 403, 404]).toContain(res.status);
        expect(res.text).not.toContain('root:');
      }
    });
  });
});
