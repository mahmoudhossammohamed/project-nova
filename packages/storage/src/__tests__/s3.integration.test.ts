import { strict as assert } from 'node:assert';
import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import { CreateBucketCommand, DeleteBucketCommand } from '@aws-sdk/client-s3';
import { S3StorageProvider, StorageObjectNotFoundError } from '../index';
import { makeTempDir, readAll, removeDir } from './helpers';

/**
 * Optional integration test against a real S3-compatible server (SeaweedFS, MinIO, …).
 * Enabled only when NOVA_S3_TEST_ENDPOINT is set – see packages/storage/README.md.
 *   NOVA_S3_TEST_ENDPOINT=http://localhost:59101 NOVA_S3_TEST_ACCESS_KEY=… NOVA_S3_TEST_SECRET_KEY=… npm test -w @nova/storage
 */
const endpoint = process.env.NOVA_S3_TEST_ENDPOINT;
const enabled = Boolean(endpoint);

describe(
  'S3StorageProvider (real S3-compatible server)',
  { skip: !enabled && 'NOVA_S3_TEST_ENDPOINT not set' },
  () => {
    const bucket = `nova-it-${Date.now()}-${randomBytes(3).toString('hex')}`;
    let storage: S3StorageProvider;
    let work: string;

    before(async () => {
      work = await makeTempDir('s3it-');
      storage = new S3StorageProvider({
        provider: 's3',
        bucket,
        region: process.env.NOVA_S3_TEST_REGION ?? 'us-east-1',
        endpoint,
        forcePathStyle: true,
        accessKeyId: process.env.NOVA_S3_TEST_ACCESS_KEY ?? '',
        secretAccessKey: process.env.NOVA_S3_TEST_SECRET_KEY ?? '',
      });
      await storage.s3Client.send(new CreateBucketCommand({ Bucket: bucket }));
    });

    after(async () => {
      await storage.deletePrefix('videos/').catch(() => undefined);
      await storage.s3Client
        .send(new DeleteBucketCommand({ Bucket: bucket }))
        .catch(() => undefined);
      await removeDir(work);
    });

    test('presigned upload enforces content type and length; presigned read works and is tamper-proof', async () => {
      const key = 'videos/it1/source.mp4';
      const payload = Buffer.from('presigned payload');
      const signed = await storage.createUploadUrl({
        key,
        contentType: 'video/mp4',
        sizeBytes: payload.length,
        expiresInSeconds: 120,
      });

      const wrongType = await fetch(signed.url, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: payload,
      });
      assert.equal(wrongType.status, 403);
      const wrongLength = await fetch(signed.url, {
        method: 'PUT',
        headers: signed.headers,
        body: Buffer.concat([payload, payload]),
      });
      assert.equal(wrongLength.status, 403);
      assert.deepEqual(await storage.head(key), { exists: false });

      const ok = await fetch(signed.url, { method: 'PUT', headers: signed.headers, body: payload });
      assert.equal(ok.status, 200);
      const head = await storage.head(key);
      assert.ok(
        head.exists && head.sizeBytes === payload.length && head.contentType === 'video/mp4',
      );

      const readUrl = await storage.createReadUrl(key, { expiresInSeconds: 60 });
      const res = await fetch(readUrl);
      assert.equal(res.status, 200);
      assert.equal(Buffer.from(await res.arrayBuffer()).toString(), 'presigned payload');
      const tampered = await fetch(
        readUrl.replace(/X-Amz-Signature=[0-9a-f]+/, `X-Amz-Signature=${'0'.repeat(64)}`),
      );
      assert.equal(tampered.status, 403);
      const noSig = await fetch(`${endpoint}/${bucket}/${key}`);
      assert.ok(noSig.status === 403 || noSig.status === 401);
    });

    test('put/head/readRange/getStream/download/delete roundtrip with metadata', async () => {
      const key = 'videos/it2/hls/master.m3u8';
      await storage.put({
        key,
        body: Buffer.from('#EXTM3U\n#EXT-X-ENDLIST\n'),
        contentType: 'application/vnd.apple.mpegurl',
        cacheControl: 'public, max-age=30',
      });
      const head = await storage.head(key);
      assert.ok(head.exists && head.contentType === 'application/vnd.apple.mpegurl');
      assert.equal((await storage.readRange(key, 0, 6)).toString(), '#EXTM3U');
      assert.equal(
        (await readAll(await storage.getStream(key, { start: 8, end: 10 }))).toString(),
        '#EX',
      );
      assert.equal((await storage.readRange(key, 1000, 1010)).length, 0);
      const dest = path.join(work, 'dl', 'master.m3u8');
      await storage.download(key, dest);
      assert.match(await fs.readFile(dest, 'utf8'), /^#EXTM3U/);
      await storage.delete(key);
      await storage.delete(key);
      assert.deepEqual(await storage.head(key), { exists: false });
      await assert.rejects(storage.getStream(key), StorageObjectNotFoundError);

      await storage.put({
        key: 'videos/it2/stream.bin',
        body: Readable.from([Buffer.alloc(1000, 1), Buffer.alloc(1000, 2)]),
        contentType: 'application/octet-stream',
      });
      const h = await storage.head('videos/it2/stream.bin');
      assert.ok(h.exists && h.sizeBytes === 2000);
    });

    test('multipart upload of a larger file keeps content intact', async () => {
      const file = path.join(work, 'big.bin');
      const data = randomBytes(18 * 1024 * 1024);
      await fs.writeFile(file, data);
      const res = await storage.upload('videos/it3/big.mp4', file, 'video/mp4', {
        cacheControl: 'public, max-age=31536000, immutable',
      });
      assert.equal(res.sizeBytes, data.length);
      const dest = path.join(work, 'big.out');
      await storage.download('videos/it3/big.mp4', dest);
      const digest = async (p: string) =>
        createHash('sha256')
          .update(await fs.readFile(p))
          .digest('hex');
      assert.equal(await digest(dest), await digest(file));
    });

    test('deletePrefix removes more than one listing page and leaves siblings alone', async () => {
      const total = 1105;
      const keys = Array.from(
        { length: total },
        (_, i) => `videos/it4/seg_${String(i).padStart(5, '0')}.ts`,
      );
      for (let i = 0; i < keys.length; i += 50) {
        await Promise.all(
          keys
            .slice(i, i + 50)
            .map((key) => storage.put({ key, body: Buffer.from('x'), contentType: 'video/mp2t' })),
        );
      }
      await storage.put({
        key: 'videos/it40/keep.ts',
        body: Buffer.from('x'),
        contentType: 'video/mp2t',
      });
      assert.equal(await storage.deletePrefix('videos/it4/'), total);
      assert.deepEqual(await storage.head('videos/it4/seg_00000.ts'), { exists: false });
      assert.ok((await storage.head('videos/it40/keep.ts')).exists);
      assert.equal(await storage.deletePrefix('videos/it4/'), 0);
    });
  },
);
