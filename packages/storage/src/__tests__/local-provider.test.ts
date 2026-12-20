import { strict as assert } from 'node:assert';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import {
  InvalidStorageKeyError,
  LocalStorageProvider,
  PayloadTooLargeError,
  StorageObjectNotFoundError,
  verifyLocalRequest,
} from '../index';
import { listFilesRecursive, makeTempDir, readAll, removeDir } from './helpers';

const SECRET = 'unit-test-secret-0123456789abcdef';
const API = 'http://api.test:3000';

describe('LocalStorageProvider', () => {
  let work: string;
  let root: string;
  let outside: string;
  const clock = Date.UTC(2030, 0, 1);
  let storage: LocalStorageProvider;

  before(async () => {
    work = await makeTempDir('local-');
    root = path.join(work, 'root');
    outside = path.join(work, 'outside');
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(outside, 'secret.txt'), 'top secret');
    storage = new LocalStorageProvider(
      { provider: 'local', rootDir: root, apiPublicUrl: `${API}/`, signingSecret: SECRET },
      { now: () => clock },
    );
  });
  after(() => removeDir(work));

  test('put/head/get roundtrip persists the content type and cache control', async () => {
    await storage.put({
      key: 'videos/v1/hls/master.m3u8',
      body: Buffer.from('#EXTM3U\n'),
      contentType: 'application/vnd.apple.mpegurl',
      cacheControl: 'public, max-age=30',
    });
    const head = await storage.head('videos/v1/hls/master.m3u8');
    assert.ok(head.exists);
    assert.equal(head.sizeBytes, 8);
    assert.equal(head.contentType, 'application/vnd.apple.mpegurl');
    assert.ok(head.etag);
    assert.equal(
      (await readAll(await storage.getStream('videos/v1/hls/master.m3u8'))).toString(),
      '#EXTM3U\n',
    );
    const meta = await storage.getMetadata('videos/v1/hls/master.m3u8');
    assert.equal(meta?.cacheControl, 'public, max-age=30');
    assert.deepEqual(await storage.head('videos/v1/missing.mp4'), { exists: false });
  });

  test('content type is authoritative from the sidecar, with an extension fallback', async () => {
    await storage.put({ key: 'misc/blob.bin', body: Buffer.from('x'), contentType: 'video/mp4' });
    const head = await storage.head('misc/blob.bin');
    assert.ok(head.exists && head.contentType === 'video/mp4');

    await fs.mkdir(path.join(root, 'manual'), { recursive: true });
    await fs.writeFile(path.join(root, 'manual', 'copied.png'), 'png');
    const manual = await storage.head('manual/copied.png');
    assert.ok(manual.exists && manual.contentType === 'image/png');
  });

  test('stream input, upload from file, download and ranges', async () => {
    const payload = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));
    await storage.put({
      key: 'videos/v2/source.mp4',
      body: Readable.from([payload.subarray(0, 2000), payload.subarray(2000)]),
      contentType: 'video/mp4',
    });
    assert.deepEqual(await storage.readRange('videos/v2/source.mp4', 0, 3), payload.subarray(0, 4));
    assert.deepEqual(
      await storage.readRange('videos/v2/source.mp4', 4990, 6000),
      payload.subarray(4990),
    );
    assert.equal((await storage.readRange('videos/v2/source.mp4', 9000, 9100)).length, 0);
    const slice = await readAll(
      await storage.getStream('videos/v2/source.mp4', { start: 10, end: 19 }),
    );
    assert.deepEqual(slice, payload.subarray(10, 20));
    const tail = await readAll(await storage.getStream('videos/v2/source.mp4', { start: 4900 }));
    assert.deepEqual(tail, payload.subarray(4900));

    const local = path.join(work, 'local-upload.bin');
    await fs.writeFile(local, payload);
    const res = await storage.upload('videos/v3/copy.bin', local, 'application/octet-stream', {
      cacheControl: 'public, max-age=1',
    });
    assert.equal(res.sizeBytes, 5000);

    const dest = path.join(work, 'dl', 'nested', 'out.bin');
    await storage.download('videos/v3/copy.bin', dest);
    assert.deepEqual(await fs.readFile(dest), payload);
    await assert.rejects(storage.download('videos/none.bin', dest), StorageObjectNotFoundError);
    await assert.rejects(storage.readRange('videos/none.bin', 0, 1), StorageObjectNotFoundError);
    await assert.rejects(storage.getStream('videos/none.bin'), StorageObjectNotFoundError);
    await assert.rejects(storage.readRange('videos/v2/source.mp4', 5, 1), RangeError);
  });

  test('rejects traversal, absolute, backslash, dot-segment and internal-directory keys', async () => {
    const bad = [
      '../outside/secret.txt',
      'videos/../../outside/secret.txt',
      '/etc/passwd',
      'a\\b',
      'a//b',
      'a/./b',
      '.nova-meta/videos/v1/hls/master.m3u8.json',
      '.nova-tmp/x',
      'videos/v1/',
      '',
      'bad\u0000key',
      'new\nline',
    ];
    for (const key of bad) {
      await assert.rejects(storage.head(key), InvalidStorageKeyError, JSON.stringify(key));
      await assert.rejects(
        storage.put({ key, body: Buffer.from('x'), contentType: 'text/plain' }),
        /Invalid storage key/,
        JSON.stringify(key),
      );
      await assert.rejects(storage.delete(key), /Invalid storage key/);
    }
    assert.deepEqual(await listFilesRecursive(outside), ['secret.txt']);
  });

  test('symlinks pointing outside the root are never readable or writable through the provider', async () => {
    await fs.mkdir(path.join(root, 'links'), { recursive: true });
    await fs.symlink(path.join(outside, 'secret.txt'), path.join(root, 'links', 'file.txt'));
    await fs.symlink(outside, path.join(root, 'links', 'dir'));
    assert.deepEqual(await storage.head('links/file.txt'), { exists: false });
    await assert.rejects(storage.getStream('links/file.txt'), StorageObjectNotFoundError);
    assert.deepEqual(await storage.head('links/dir/secret.txt'), { exists: false });
    await assert.rejects(
      storage.put({
        key: 'links/dir/planted.txt',
        body: Buffer.from('x'),
        contentType: 'text/plain',
      }),
      /outside the storage root/,
    );
    assert.deepEqual(await listFilesRecursive(outside), ['secret.txt']);
  });

  test('writes are atomic: failures leave no partial object or temp files', async () => {
    const boom = new Readable({
      read() {
        this.push(Buffer.from('partial'));
        this.destroy(new Error('connection reset'));
      },
    });
    await assert.rejects(
      storage.put({ key: 'atomic/a.bin', body: boom, contentType: 'x/y' }),
      /connection reset/,
    );
    assert.deepEqual(await storage.head('atomic/a.bin'), { exists: false });

    await assert.rejects(
      storage.put({
        key: 'atomic/b.bin',
        body: Readable.from([Buffer.alloc(600), Buffer.alloc(600)]),
        contentType: 'x/y',
        maxBytes: 1000,
      }),
      PayloadTooLargeError,
    );
    assert.deepEqual(await storage.head('atomic/b.bin'), { exists: false });
    const tmp = await fs.readdir(path.join(root, '.nova-tmp'));
    assert.deepEqual(tmp, []);
  });

  test('overwrites replace the object atomically; concurrent writers never interleave', async () => {
    await storage.put({ key: 'atomic/c.bin', body: Buffer.from('old'), contentType: 'a/b' });
    const payloads = Array.from({ length: 8 }, (_, i) => Buffer.alloc(200_000, 65 + i));
    await Promise.all(
      payloads.map((body) => storage.put({ key: 'atomic/c.bin', body, contentType: 'a/b' })),
    );
    const final = await readAll(await storage.getStream('atomic/c.bin'));
    assert.ok(
      payloads.some((p) => p.equals(final)),
      'final content is one complete payload',
    );
  });

  test('delete is idempotent and removes metadata; deletePrefix is segment-aligned', async () => {
    for (const key of ['del/ab/1.ts', 'del/ab/sub/2.ts', 'del/abc/3.ts']) {
      await storage.put({ key, body: Buffer.from(key), contentType: 'video/mp2t' });
    }
    await storage.delete('del/abc/3.ts');
    await storage.delete('del/abc/3.ts');
    assert.deepEqual(await storage.head('del/abc/3.ts'), { exists: false });
    await storage.put({
      key: 'del/abc/3.ts',
      body: Buffer.from('again'),
      contentType: 'video/mp2t',
    });

    assert.equal(await storage.deletePrefix('del/ab/'), 2);
    assert.deepEqual(await storage.head('del/ab/1.ts'), { exists: false });
    assert.ok((await storage.head('del/abc/3.ts')).exists);
    assert.equal(await storage.deletePrefix('del/ab/'), 0);
    const meta = await listFilesRecursive(path.join(root, '.nova-meta', 'del'));
    assert.deepEqual(meta, ['abc/3.ts.json']);

    for (const prefix of ['', '/', 'del', '../', 'del/../', 'a//']) {
      await assert.rejects(storage.deletePrefix(prefix), InvalidStorageKeyError, prefix);
    }
    assert.ok((await storage.head('del/abc/3.ts')).exists);
  });

  test('signed upload URL targets the API route and verifies with the shared helper', async () => {
    const signed = await storage.createUploadUrl({
      key: 'videos/v9/source.mp4',
      contentType: 'video/mp4',
      sizeBytes: 12345,
      expiresInSeconds: 600,
    });
    assert.equal(signed.method, 'PUT');
    assert.deepEqual(signed.headers, { 'Content-Type': 'video/mp4' });
    assert.equal(signed.expiresAt.getTime(), clock + 600_000);
    const url = new URL(signed.url);
    assert.equal(url.origin + url.pathname, `${API}/api/v1/storage/local/videos/v9/source.mp4`);
    const query = Object.fromEntries(url.searchParams);
    assert.equal(query.max, '12345');
    const verdict = verifyLocalRequest({
      method: 'PUT',
      key: 'videos/v9/source.mp4',
      query,
      secret: SECRET,
      contentType: 'video/mp4',
      now: clock,
    });
    assert.ok(verdict.ok && verdict.kind === 'upload' && verdict.maxBytes === 12345);
    await assert.rejects(
      storage.createUploadUrl({
        key: '../x',
        contentType: 'a/b',
        sizeBytes: 1,
        expiresInSeconds: 60,
      }),
      InvalidStorageKeyError,
    );
    await assert.rejects(
      storage.createUploadUrl({
        key: 'a/b',
        contentType: 'a/b',
        sizeBytes: 1,
        expiresInSeconds: 0,
      }),
      RangeError,
    );
  });

  test('read, prefix and public/private URLs', async () => {
    const read = new URL(await storage.createReadUrl('chat/c1/f.jpg', { expiresInSeconds: 60 }));
    assert.equal(read.pathname, '/api/v1/media/chat/c1/f.jpg');
    assert.ok(
      verifyLocalRequest({
        method: 'GET',
        key: 'chat/c1/f.jpg',
        query: Object.fromEntries(read.searchParams),
        secret: SECRET,
        now: clock,
      }).ok,
    );

    const prefixUrl = new URL(
      await storage.createPrefixReadUrl('videos/v9/', 'videos/v9/hls/master.m3u8', {
        expiresInSeconds: 120,
      }),
    );
    assert.equal(prefixUrl.pathname, '/api/v1/media/videos/v9/hls/master.m3u8');
    assert.equal(prefixUrl.searchParams.get('prefix'), 'videos/v9/');
    const q = Object.fromEntries(prefixUrl.searchParams);
    const seg = verifyLocalRequest({
      method: 'GET',
      key: 'videos/v9/hls/720p/seg_0.ts',
      query: q,
      secret: SECRET,
      now: clock,
    });
    assert.ok(seg.ok && seg.kind === 'prefix');
    assert.equal(
      verifyLocalRequest({
        method: 'GET',
        key: 'videos/v9/hls/720p/seg_0.ts',
        query: q,
        secret: SECRET,
        now: clock + 121_000,
      }).ok,
      false,
    );
    await assert.rejects(
      storage.createPrefixReadUrl('videos/v9/', 'videos/v10/hls/master.m3u8', {
        expiresInSeconds: 60,
      }),
      InvalidStorageKeyError,
    );

    assert.equal(
      storage.getPublicUrl('videos/v1/thumb.jpg'),
      `${API}/api/v1/media/videos/v1/thumb.jpg`,
    );
    assert.equal(
      await storage.getUrl('avatars/u/a b.jpg'),
      `${API}/api/v1/media/avatars/u/a%20b.jpg`,
    );
    assert.throws(() => storage.getPublicUrl('chat/c1/f.jpg'), InvalidStorageKeyError);
    assert.throws(() => storage.getPublicUrl('verification/u/id.jpg'), InvalidStorageKeyError);
    const privateUrl = await storage.getUrl('verification/u/id.jpg', { expiresInSeconds: 30 });
    assert.match(
      privateUrl,
      /\/api\/v1\/media\/verification\/u\/id\.jpg\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
  });

  test('cdnBaseUrl overrides public URLs only', async () => {
    const withCdn = new LocalStorageProvider({
      provider: 'local',
      rootDir: root,
      apiPublicUrl: API,
      signingSecret: SECRET,
      cdnBaseUrl: 'https://cdn.example.com/media/',
    });
    assert.equal(
      withCdn.getPublicUrl('videos/v1/thumb.jpg'),
      'https://cdn.example.com/media/videos/v1/thumb.jpg',
    );
    assert.match(
      await withCdn.getUrl('chat/a/b.jpg'),
      new RegExp(`^${API}/api/v1/media/chat/a/b.jpg\\?`),
    );
  });

  test('constructor validates configuration', () => {
    assert.throws(
      () =>
        new LocalStorageProvider({
          provider: 'local',
          rootDir: 'relative/dir',
          apiPublicUrl: API,
          signingSecret: SECRET,
        }),
      /absolute/,
    );
    assert.throws(
      () =>
        new LocalStorageProvider({
          provider: 'local',
          rootDir: root,
          apiPublicUrl: API,
          signingSecret: '',
        }),
      /signingSecret/,
    );
  });
});
