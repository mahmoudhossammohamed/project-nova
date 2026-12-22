import { rm } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { MALWARE_SCANNER, type MalwareScanner, type ScanVerdict } from '../src/common/malware';
import { STORAGE_PROVIDER } from '../src/common/media';
import { LocalStorageProvider } from '@nova/storage';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';
import { auth, createLoggedInUser } from './helpers/factories';
import { localPath, STORAGE_ROOT } from './helpers/b1-app';
import path from 'node:path';

const API = '/api/v1';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(120, 1),
]);

class FakeScanner implements MalwareScanner {
  readonly name = 'fake';
  readonly active = true;
  verdict: ScanVerdict = { status: 'clean' };
  scanned: Buffer[] = [];
  async scan(stream: Readable): Promise<ScanVerdict> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    this.scanned.push(Buffer.concat(chunks));
    return this.verdict;
  }
}

describe('Upload validation and malware scanning (e2e)', () => {
  let ctx: TestApp;
  const scanner = new FakeScanner();
  const root = path.resolve(STORAGE_ROOT, '..', 'e2e-storage-malware');
  beforeAll(async () => {
    const disk = new LocalStorageProvider({
      provider: 'local',
      rootDir: root,
      signingSecret: process.env.MEDIA_SIGNING_SECRET as string,
      apiPublicUrl: 'http://api.test',
    });
    ctx = await createTestApp({
      customize: (builder) =>
        builder
          .overrideProvider(STORAGE_PROVIDER)
          .useValue(disk)
          .overrideProvider(MALWARE_SCANNER)
          .useValue(scanner),
    });
  });
  afterAll(async () => {
    await ctx.close();
    await rm(root, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await resetDb(ctx);
    scanner.verdict = { status: 'clean' };
    scanner.scanned = [];
  });

  async function startUpload(
    token: string,
    body: Record<string, unknown> = {
      purpose: 'AVATAR',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
    },
  ) {
    const res = await auth(ctx.http.post(`${API}/uploads`), token)
      .send(body)
      .expect(201);
    return res.body as { uploadId: string; url: string; headers: Record<string, string> };
  }
  const put = (target: { url: string; headers: Record<string, string> }, body: Buffer) =>
    ctx.http.put(localPath(target.url)).set(target.headers).send(body).expect(200);
  const complete = (token: string, id: string) =>
    auth(ctx.http.post(`${API}/uploads/${id}/complete`), token);

  it('streams every completed upload through the scanner and accepts clean files', async () => {
    const { accessToken } = await createLoggedInUser(ctx);
    const target = await startUpload(accessToken);
    await put(target, PNG);
    await complete(accessToken, target.uploadId).expect(200);
    expect(scanner.scanned).toHaveLength(1);
    expect(scanner.scanned[0]!.equals(PNG)).toBe(true);
    const asset = await ctx.prisma.mediaAsset.findUniqueOrThrow({ where: { id: target.uploadId } });
    expect(asset.status).toBe('UPLOADED');
  });

  it('rejects an infected file: asset REJECTED, object deleted, security event + metric recorded', async () => {
    const { accessToken, user } = await createLoggedInUser(ctx);
    const target = await startUpload(accessToken);
    await put(target, PNG);
    scanner.verdict = { status: 'infected', signature: 'Eicar-Test-Signature' };
    const res = await complete(accessToken, target.uploadId).expect(400);
    expect(res.body.code).toBe('UPLOAD_INVALID');
    expect(res.body.message).not.toContain('Eicar'); // the signature is never echoed to the client
    const asset = await ctx.prisma.mediaAsset.findUniqueOrThrow({ where: { id: target.uploadId } });
    expect(asset.status).toBe('REJECTED');
    const head = await ctx
      .get<{ head(key: string): Promise<{ exists: boolean }> }>(STORAGE_PROVIDER)
      .head(asset.key);
    expect(head.exists).toBe(false);
    const event = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: 'security.malware_detected' },
    });
    expect(event.actorId).toBe(user.id);
    expect(event.metadata).toMatchObject({ purpose: 'AVATAR', malware: 'Eicar-Test-Signature' });
    // a rejected upload can never be claimed
    await auth(ctx.http.put(`${API}/me/avatar`), accessToken)
      .send({ uploadId: target.uploadId })
      .expect(404);
  });

  it('fails closed when the scanner cannot decide: 503, the upload stays pending and can be retried', async () => {
    const { accessToken } = await createLoggedInUser(ctx);
    const target = await startUpload(accessToken);
    await put(target, PNG);
    scanner.verdict = { status: 'error', reason: 'scanner unavailable' };
    await complete(accessToken, target.uploadId).expect(503);
    expect(
      (await ctx.prisma.mediaAsset.findUniqueOrThrow({ where: { id: target.uploadId } })).status,
    ).toBe('PENDING');
    await auth(ctx.http.put(`${API}/me/avatar`), accessToken)
      .send({ uploadId: target.uploadId })
      .expect((r) => expect([404, 409]).toContain(r.status));
    scanner.verdict = { status: 'clean' };
    await complete(accessToken, target.uploadId).expect(200);
  });

  describe('format validation still runs before the scan', () => {
    it('rejects content that does not match the declared type without scanning it', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const target = await startUpload(accessToken);
      await put(target, Buffer.alloc(PNG.length, 7));
      const res = await complete(accessToken, target.uploadId).expect(400);
      expect(res.body.code).toBe('UPLOAD_INVALID');
      expect(scanner.scanned).toHaveLength(0);
      expect(
        await ctx.prisma.auditLog.count({ where: { action: 'security.upload_rejected' } }),
      ).toBe(1);
    });

    it('rejects executables disguised as images (MZ / ELF / script / HTML payloads)', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const payloads: Array<[string, Buffer]> = [
        ['windows executable', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 0)])],
        [
          'elf binary',
          Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.alloc(200, 0)]),
        ],
        ['shell script', Buffer.from('#!/bin/sh\nrm -rf /\n'.padEnd(200, ' '))],
        ['html/xss', Buffer.from('<html><script>alert(1)</script></html>'.padEnd(200, ' '))],
        [
          'svg with script',
          Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'.padEnd(
              200,
              ' ',
            ),
          ),
        ],
      ];
      for (const [name, bytes] of payloads) {
        const target = await startUpload(accessToken, {
          purpose: 'AVATAR',
          mimeType: 'image/png',
          sizeBytes: bytes.length,
        });
        await put(target, bytes);
        const res = await complete(accessToken, target.uploadId);
        expect([name, res.status]).toEqual([name, 400]);
      }
      expect(scanner.scanned).toHaveLength(0);
    });

    it('refuses dangerous MIME types and oversized or empty files up front', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      for (const mimeType of [
        'text/html',
        'image/svg+xml',
        'application/x-msdownload',
        'application/javascript',
        'application/octet-stream',
      ]) {
        const res = await auth(ctx.http.post(`${API}/uploads`), accessToken).send({
          purpose: 'AVATAR',
          mimeType,
          sizeBytes: 100,
        });
        expect([mimeType, res.status]).toEqual([mimeType, 415]);
      }
      await auth(ctx.http.post(`${API}/uploads`), accessToken)
        .send({ purpose: 'AVATAR', mimeType: 'image/png', sizeBytes: 500 * 1024 * 1024 })
        .expect(413);
      await auth(ctx.http.post(`${API}/uploads`), accessToken)
        .send({ purpose: 'AVATAR', mimeType: 'image/png', sizeBytes: 0 })
        .expect(400);
      await auth(ctx.http.post(`${API}/uploads`), accessToken)
        .send({ purpose: 'VIDEO_SOURCE', mimeType: 'video/mp4', sizeBytes: 100 })
        .expect(400);
    });

    it('rejects a body larger than the declared size', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const target = await startUpload(accessToken, {
        purpose: 'AVATAR',
        mimeType: 'image/png',
        sizeBytes: PNG.length,
      });
      await ctx.http
        .put(localPath(target.url))
        .set(target.headers)
        .send(Buffer.concat([PNG, Buffer.alloc(5000, 1)]))
        .expect((r) => expect([200, 400, 413]).toContain(r.status));
      const res = await complete(accessToken, target.uploadId);
      expect([400, 409]).toContain(res.status);
      expect(scanner.scanned.every((b) => b.length <= PNG.length)).toBe(true);
    });
  });

  describe('authorisation of uploads', () => {
    it('requires authentication and only the owner can complete an upload (no IDOR)', async () => {
      const owner = await createLoggedInUser(ctx);
      const other = await createLoggedInUser(ctx);
      await ctx.http
        .post(`${API}/uploads`)
        .send({ purpose: 'AVATAR', mimeType: 'image/png', sizeBytes: 100 })
        .expect(401);
      const target = await startUpload(owner.accessToken);
      await put(target, PNG);
      await complete(other.accessToken, target.uploadId).expect(404);
      await auth(ctx.http.put(`${API}/me/avatar`), other.accessToken)
        .send({ uploadId: target.uploadId })
        .expect(404);
      await complete(owner.accessToken, target.uploadId).expect(200);
      await ctx.http.post(`${API}/uploads/${target.uploadId}/complete`).expect(401);
    });

    it('signed upload URLs are bound to the object: tampering or reusing for another type is refused', async () => {
      const { accessToken } = await createLoggedInUser(ctx);
      const target = await startUpload(accessToken);
      const url = new URL(target.url);
      url.searchParams.set('sig', 'forged');
      await ctx.http
        .put(`${url.pathname}${url.search}`)
        .set(target.headers)
        .send(PNG)
        .expect((r) => expect([401, 403]).toContain(r.status));
      await ctx.http
        .put(localPath(target.url))
        .set({ ...target.headers, 'Content-Type': 'text/html' })
        .send(PNG)
        .expect((r) => expect([400, 401, 403, 415]).toContain(r.status));
    });
  });
});
