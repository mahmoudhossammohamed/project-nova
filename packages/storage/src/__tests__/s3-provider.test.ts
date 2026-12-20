import { strict as assert } from 'node:assert';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import {
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';
import {
  InvalidStorageKeyError,
  PayloadTooLargeError,
  S3StorageProvider,
  StorageError,
  StorageObjectNotFoundError,
  computePublicBase,
} from '../index';
import type { S3StorageConfig } from '../index';
import { makeTempDir, readAll, removeDir } from './helpers';

const baseConfig: S3StorageConfig = {
  provider: 's3',
  bucket: 'nova-media',
  region: 'us-east-1',
  endpoint: 'http://localhost:9000',
  forcePathStyle: true,
  accessKeyId: 'AKIATEST',
  secretAccessKey: 'secret-secret',
};

const notFound = () =>
  Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
// minimal stand-in for the SDK's `SdkStream` body: a Readable that also offers transformToByteArray()
const body = (content: string | Buffer) => {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Object.assign(Readable.from([buf]), {
    transformToByteArray: async () => new Uint8Array(buf),
  }) as never;
};

describe('S3StorageProvider (mocked client)', () => {
  const s3Mock = mockClient(S3Client);
  let storage: S3StorageProvider;
  let work: string;

  before(async () => {
    work = await makeTempDir('s3-');
  });
  after(() => removeDir(work));
  beforeEach(() => {
    s3Mock.reset();
    storage = new S3StorageProvider(baseConfig);
  });
  afterEach(() => s3Mock.reset());

  test('presigned PUT binds content type and content length and carries no SDK checksum params', async () => {
    const signed = await storage.createUploadUrl({
      key: 'videos/v1/source.mp4',
      contentType: 'video/mp4',
      sizeBytes: 4242,
      expiresInSeconds: 900,
    });
    const url = new URL(signed.url);
    assert.equal(url.origin, 'http://localhost:9000');
    assert.equal(url.pathname, '/nova-media/videos/v1/source.mp4');
    assert.equal(url.searchParams.get('X-Amz-Expires'), '900');
    assert.equal(url.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
    const signedHeaders = (url.searchParams.get('X-Amz-SignedHeaders') ?? '').split(';');
    assert.deepEqual(signedHeaders.sort(), ['content-length', 'content-type', 'host']);
    assert.equal(url.searchParams.has('x-amz-checksum-crc32'), false);
    assert.equal(url.searchParams.has('x-amz-sdk-checksum-algorithm'), false);
    assert.equal(signed.method, 'PUT');
    assert.deepEqual(signed.headers, { 'Content-Type': 'video/mp4' });
    assert.ok(signed.expiresAt.getTime() > Date.now() + 890_000);
  });

  test('content length binding can be disabled', async () => {
    const loose = new S3StorageProvider(baseConfig, { bindContentLength: false });
    const signed = await loose.createUploadUrl({
      key: 'a/b.mp4',
      contentType: 'video/mp4',
      sizeBytes: 5,
      expiresInSeconds: 60,
    });
    const headers = new URL(signed.url).searchParams.get('X-Amz-SignedHeaders');
    assert.equal(headers, 'content-type;host');
  });

  test('presigned GET and prefix URLs; expiry bounds are validated', async () => {
    const read = new URL(await storage.createReadUrl('chat/c/f.jpg', { expiresInSeconds: 120 }));
    assert.equal(read.pathname, '/nova-media/chat/c/f.jpg');
    assert.equal(read.searchParams.get('X-Amz-Expires'), '120');
    const prefixUrl = new URL(
      await storage.createPrefixReadUrl('videos/v1/', 'videos/v1/hls/master.m3u8', {
        expiresInSeconds: 60,
      }),
    );
    assert.equal(prefixUrl.pathname, '/nova-media/videos/v1/hls/master.m3u8');
    await assert.rejects(
      storage.createPrefixReadUrl('videos/v1/', 'videos/v2/hls/master.m3u8', {
        expiresInSeconds: 60,
      }),
      InvalidStorageKeyError,
    );
    await assert.rejects(
      storage.createReadUrl('a/b', { expiresInSeconds: 8 * 24 * 3600 }),
      RangeError,
    );
    await assert.rejects(
      storage.createReadUrl('../a', { expiresInSeconds: 10 }),
      InvalidStorageKeyError,
    );
  });

  test('public URLs: CDN, path-style, virtual-hosted and AWS defaults; private keys never get one', async () => {
    assert.equal(
      storage.getPublicUrl('videos/v1/thumb.jpg'),
      'http://localhost:9000/nova-media/videos/v1/thumb.jpg',
    );
    assert.equal(
      computePublicBase({ ...baseConfig, cdnBaseUrl: 'https://cdn.example.com/' }),
      'https://cdn.example.com',
    );
    assert.equal(
      computePublicBase({
        ...baseConfig,
        forcePathStyle: false,
        endpoint: 'https://s3.example.com',
      }),
      'https://nova-media.s3.example.com',
    );
    assert.equal(
      computePublicBase({ ...baseConfig, endpoint: undefined, region: 'eu-west-2' }),
      'https://nova-media.s3.eu-west-2.amazonaws.com',
    );
    const cdn = new S3StorageProvider({ ...baseConfig, cdnBaseUrl: 'https://cdn.example.com' });
    assert.equal(
      cdn.getPublicUrl('avatars/u/a b.jpg'),
      'https://cdn.example.com/avatars/u/a%20b.jpg',
    );
    assert.equal(await cdn.getUrl('avatars/u/a.jpg'), 'https://cdn.example.com/avatars/u/a.jpg');
    for (const key of ['chat/c/x.jpg', 'verification/u/id.jpg']) {
      assert.throws(() => cdn.getPublicUrl(key), InvalidStorageKeyError);
      const url = await cdn.getUrl(key);
      assert.match(
        url,
        /^http:\/\/localhost:9000\/nova-media\//,
        'private keys are presigned at the bucket, never the CDN',
      );
      assert.match(url, /X-Amz-Signature=/);
    }
  });

  test('head maps 404 to exists:false and strips ETag quotes', async () => {
    s3Mock.on(HeadObjectCommand, { Key: 'a/b.mp4' }).resolves({
      ContentLength: 99,
      ContentType: 'video/mp4',
      ETag: '"abc123"',
      LastModified: new Date(0),
    });
    s3Mock.on(HeadObjectCommand, { Key: 'a/missing.mp4' }).rejects(notFound());
    s3Mock.on(HeadObjectCommand, { Key: 'a/boom.mp4' }).rejects(
      Object.assign(new Error('denied'), {
        name: 'Forbidden',
        $metadata: { httpStatusCode: 403 },
      }),
    );
    assert.deepEqual(await storage.head('a/b.mp4'), {
      exists: true,
      sizeBytes: 99,
      contentType: 'video/mp4',
      etag: 'abc123',
      lastModified: new Date(0),
    });
    assert.deepEqual(await storage.head('a/missing.mp4'), { exists: false });
    await assert.rejects(
      storage.head('a/boom.mp4'),
      (e: unknown) => e instanceof StorageError && /403/.test((e as Error).message),
    );
  });

  test('readRange issues an inclusive Range request; getStream/download translate NoSuchKey', async () => {
    s3Mock.on(GetObjectCommand, { Key: 'a/b.bin' }).callsFake(() => ({ Body: body('hello') }));
    s3Mock
      .on(GetObjectCommand, { Key: 'a/none.bin' })
      .rejects(
        Object.assign(new Error('x'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } }),
      );
    assert.equal((await storage.readRange('a/b.bin', 0, 4)).toString(), 'hello');
    assert.equal(s3Mock.commandCalls(GetObjectCommand)[0].args[0].input.Range, 'bytes=0-4');
    assert.equal(
      (await readAll(await storage.getStream('a/b.bin', { start: 2 }))).toString(),
      'hello',
    );
    assert.equal(s3Mock.commandCalls(GetObjectCommand)[1].args[0].input.Range, 'bytes=2-');
    await assert.rejects(storage.getStream('a/none.bin'), StorageObjectNotFoundError);
    await assert.rejects(storage.readRange('a/none.bin', 0, 1), StorageObjectNotFoundError);
    const dest = path.join(work, 'x', 'dl.bin');
    await storage.download('a/b.bin', dest);
    assert.equal(await fs.readFile(dest, 'utf8'), 'hello');
    await assert.rejects(
      storage.download('a/none.bin', path.join(work, 'y.bin')),
      StorageObjectNotFoundError,
    );
  });

  test('put sends content type and cache control; maxBytes is enforced', async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    await storage.put({
      key: 'videos/v/hls/master.m3u8',
      body: Buffer.from('#EXTM3U'),
      contentType: 'application/vnd.apple.mpegurl',
      cacheControl: 'public, max-age=30',
    });
    const input = s3Mock.commandCalls(PutObjectCommand)[0].args[0].input;
    assert.equal(input.Bucket, 'nova-media');
    assert.equal(input.ContentType, 'application/vnd.apple.mpegurl');
    assert.equal(input.CacheControl, 'public, max-age=30');
    await assert.rejects(
      storage.put({ key: 'a/big.bin', body: Buffer.alloc(11), contentType: 'a/b', maxBytes: 10 }),
      PayloadTooLargeError,
    );
    assert.equal(s3Mock.commandCalls(PutObjectCommand).length, 1);
  });

  test('upload: small files use one PutObject with ContentLength, large files use multipart', async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    s3Mock.on(CreateMultipartUploadCommand).resolves({ UploadId: 'u1' });
    s3Mock.on(UploadPartCommand).resolves({ ETag: '"part"' });
    s3Mock.on(CompleteMultipartUploadCommand).resolves({});

    const small = path.join(work, 'small.bin');
    await fs.writeFile(small, Buffer.alloc(1024, 1));
    assert.deepEqual(
      await storage.upload('u/small.bin', small, 'application/octet-stream', {
        cacheControl: 'public, max-age=31536000, immutable',
      }),
      { sizeBytes: 1024 },
    );
    const put = s3Mock.commandCalls(PutObjectCommand)[0].args[0].input;
    assert.equal(put.ContentLength, 1024);
    assert.equal(put.CacheControl, 'public, max-age=31536000, immutable');
    assert.equal(s3Mock.commandCalls(CreateMultipartUploadCommand).length, 0);

    const big = path.join(work, 'big.bin');
    const size = 20 * 1024 * 1024 + 5;
    const handle = await fs.open(big, 'w');
    await handle.truncate(size);
    await handle.close();
    assert.deepEqual(await storage.upload('u/big.bin', big, 'video/mp4'), { sizeBytes: size });
    assert.equal(
      s3Mock.commandCalls(CreateMultipartUploadCommand)[0].args[0].input.ContentType,
      'video/mp4',
    );
    assert.equal(s3Mock.commandCalls(UploadPartCommand).length, 3);
    assert.equal(s3Mock.commandCalls(CompleteMultipartUploadCommand).length, 1);
  });

  test('upload failures surface as StorageError with the S3 status', async () => {
    s3Mock.on(PutObjectCommand).rejects(
      Object.assign(new Error('slow down'), {
        name: 'SlowDown',
        $metadata: { httpStatusCode: 503 },
      }),
    );
    const file = path.join(work, 'f.bin');
    await fs.writeFile(file, 'x');
    await assert.rejects(
      storage.upload('u/f.bin', file, 'a/b'),
      (e: unknown) =>
        e instanceof StorageError && /SlowDown \(HTTP 503\)/.test((e as Error).message),
    );
  });

  test('delete ignores 404; deletePrefix pages through the listing and batches deletes', async () => {
    s3Mock.on(DeleteObjectCommand).rejects(notFound());
    await storage.delete('a/gone.bin');

    s3Mock
      .on(ListObjectsV2Command)
      .resolvesOnce({
        Contents: [{ Key: 'videos/v/a.ts' }, { Key: 'videos/v/b.ts' }],
        IsTruncated: true,
        NextContinuationToken: 't2',
      })
      .resolvesOnce({ Contents: [{ Key: 'videos/v/c.ts' }], IsTruncated: false });
    s3Mock.on(DeleteObjectsCommand).resolves({});
    assert.equal(await storage.deletePrefix('videos/v/'), 3);
    const lists = s3Mock.commandCalls(ListObjectsV2Command).map((c) => c.args[0].input);
    assert.deepEqual(
      lists.map((i) => [i.Prefix, i.ContinuationToken]),
      [
        ['videos/v/', undefined],
        ['videos/v/', 't2'],
      ],
    );
    const deletes = s3Mock
      .commandCalls(DeleteObjectsCommand)
      .map((c) => c.args[0].input.Delete?.Objects?.map((o) => o.Key));
    assert.deepEqual(deletes, [['videos/v/a.ts', 'videos/v/b.ts'], ['videos/v/c.ts']]);
  });

  test('deletePrefix reports partial failures and refuses unsafe prefixes', async () => {
    s3Mock.on(ListObjectsV2Command).resolves({ Contents: [{ Key: 'videos/v/a.ts' }] });
    s3Mock
      .on(DeleteObjectsCommand)
      .resolves({ Errors: [{ Key: 'videos/v/a.ts', Code: 'AccessDenied', Message: 'no' }] });
    await assert.rejects(storage.deletePrefix('videos/v/'), /AccessDenied/);
    for (const prefix of ['', '/', 'videos', '../x/']) {
      await assert.rejects(storage.deletePrefix(prefix), InvalidStorageKeyError, prefix);
    }
  });

  test('every method validates keys', async () => {
    const bad = '../etc/passwd';
    await assert.rejects(storage.head(bad), InvalidStorageKeyError);
    await assert.rejects(storage.getStream(bad), InvalidStorageKeyError);
    await assert.rejects(storage.readRange(bad, 0, 1), InvalidStorageKeyError);
    await assert.rejects(storage.delete(bad), InvalidStorageKeyError);
    await assert.rejects(
      storage.put({ key: bad, body: Buffer.from('x'), contentType: 'a/b' }),
      InvalidStorageKeyError,
    );
    await assert.rejects(
      storage.upload(bad, path.join(work, 'f.bin'), 'a/b'),
      InvalidStorageKeyError,
    );
    assert.equal(s3Mock.calls().length, 0);
  });
});
