import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { isPrivateKey } from '@nova/shared-contracts';
import {
  InvalidStorageKeyError,
  PayloadTooLargeError,
  StorageError,
  StorageObjectNotFoundError,
} from './errors';
import { assertStorageKey, assertStoragePrefix, encodeKeyPath, trimTrailingSlash } from './keys';
import {
  assertValidExpiry,
  assertValidMaxBytes,
  assertValidRange,
  MAX_READ_RANGE_BYTES,
  SizeLimitTransform,
} from './stream-utils';
import type {
  ByteRange,
  ObjectHead,
  PutObjectInput,
  S3StorageConfig,
  SignedUpload,
  StorageProvider,
} from './types';

const DEFAULT_READ_TTL_SECONDS = 15 * 60;
/** S3 presigned URLs are valid for at most 7 days. */
const MAX_TTL_SECONDS = 7 * 24 * 3600;
const DELETE_BATCH_SIZE = 1000;
/** Objects up to this size use a single PutObject; larger ones use multipart (lib-storage). */
const SINGLE_PUT_THRESHOLD_BYTES = 8 * 1024 * 1024;
const MULTIPART_PART_BYTES = 8 * 1024 * 1024;
const MULTIPART_QUEUE_SIZE = 3;

export interface S3StorageProviderOptions {
  /** Inject a preconfigured client (tests). */
  client?: S3Client;
  /**
   * Sign `content-length` into presigned PUT URLs so the stored object has exactly the declared
   * size (S3 PUT URLs cannot express a size *range*). Default `true`.
   */
  bindContentLength?: boolean;
}

function errorName(err: unknown): string {
  return (err as { name?: string } | null)?.name ?? '';
}

function httpStatus(err: unknown): number | undefined {
  return (err as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
}

function isNotFound(err: unknown): boolean {
  const name = errorName(err);
  return name === 'NotFound' || name === 'NoSuchKey' || httpStatus(err) === 404;
}

/** S3 / MinIO / SeaweedFS / R2 provider. */
export class S3StorageProvider implements StorageProvider {
  readonly name = 's3' as const;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly publicBase: string;
  private readonly bindContentLength: boolean;

  constructor(
    private readonly config: S3StorageConfig,
    options: S3StorageProviderOptions = {},
  ) {
    if (!config.bucket) throw new StorageError('CONFIG', 'S3StorageConfig.bucket is required');
    this.bucket = config.bucket;
    this.bindContentLength = options.bindContentLength ?? true;
    this.client = options.client ?? new S3Client(buildClientConfig(config));
    this.publicBase = computePublicBase(config);
  }

  get s3Client(): S3Client {
    return this.client;
  }

  // ---------------------------------------------------------------- signed URLs

  async createUploadUrl(input: {
    key: string;
    contentType: string;
    sizeBytes: number;
    expiresInSeconds: number;
  }): Promise<SignedUpload> {
    assertStorageKey(input.key);
    assertValidExpiry(input.expiresInSeconds, MAX_TTL_SECONDS);
    assertValidMaxBytes(input.sizeBytes);
    const expiresIn = Math.ceil(input.expiresInSeconds);
    const signable = new Set(['content-type']);
    const params: ConstructorParameters<typeof PutObjectCommand>[0] = {
      Bucket: this.bucket,
      Key: input.key,
      ContentType: input.contentType,
    };
    if (this.bindContentLength) {
      params.ContentLength = input.sizeBytes;
      signable.add('content-length');
    }
    const url = await getSignedUrl(this.client, new PutObjectCommand(params), {
      expiresIn,
      signableHeaders: signable,
    });
    return {
      url,
      method: 'PUT',
      headers: { 'Content-Type': input.contentType },
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    };
  }

  async createReadUrl(key: string, opts: { expiresInSeconds: number }): Promise<string> {
    assertStorageKey(key);
    assertValidExpiry(opts.expiresInSeconds, MAX_TTL_SECONDS);
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: Math.ceil(opts.expiresInSeconds),
    });
  }

  /**
   * S3 cannot sign a prefix with presigned URLs: this returns a presigned URL of `entryKey` only.
   * Relative HLS segment URLs would not carry the signature, so non-public HLS needs a CDN that
   * supports signed cookies / path-prefix policies, or the API proxy (see docs/architecture/VIDEO_PIPELINE.md).
   */
  async createPrefixReadUrl(
    prefix: string,
    entryKey: string,
    opts: { expiresInSeconds: number },
  ): Promise<string> {
    assertStoragePrefix(prefix);
    if (!entryKey.startsWith(prefix)) {
      throw new InvalidStorageKeyError('entry key must be located under the prefix');
    }
    return this.createReadUrl(entryKey, opts);
  }

  getPublicUrl(key: string): string {
    assertStorageKey(key);
    if (isPrivateKey(key)) throw new InvalidStorageKeyError('private keys have no public URL');
    return `${this.publicBase}/${encodeKeyPath(key)}`;
  }

  async getUrl(key: string, opts: { expiresInSeconds?: number } = {}): Promise<string> {
    if (isPrivateKey(key)) {
      return this.createReadUrl(key, {
        expiresInSeconds: opts.expiresInSeconds ?? DEFAULT_READ_TTL_SECONDS,
      });
    }
    return this.getPublicUrl(key);
  }

  // ---------------------------------------------------------------- reads

  async head(key: string): Promise<ObjectHead> {
    assertStorageKey(key);
    try {
      const out = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return {
        exists: true,
        sizeBytes: out.ContentLength ?? 0,
        contentType: out.ContentType,
        etag: out.ETag?.replace(/^"|"$/g, ''),
        lastModified: out.LastModified,
      };
    } catch (err) {
      if (isNotFound(err)) return { exists: false };
      throw wrapError(err, `head ${key}`);
    }
  }

  async readRange(key: string, start: number, endInclusive: number): Promise<Buffer> {
    assertStorageKey(key);
    assertValidRange(start, endInclusive);
    if (endInclusive - start + 1 > MAX_READ_RANGE_BYTES) {
      throw new RangeError(`readRange is limited to ${MAX_READ_RANGE_BYTES} bytes`);
    }
    try {
      const out = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Range: `bytes=${start}-${endInclusive}`,
        }),
      );
      return Buffer.from(await out.Body!.transformToByteArray());
    } catch (err) {
      if (isNotFound(err)) throw new StorageObjectNotFoundError(key, { cause: err });
      // a range starting past the end of the object (or of an empty one) yields no bytes
      if (httpStatus(err) === 416 || errorName(err) === 'InvalidRange') return Buffer.alloc(0);
      throw wrapError(err, `readRange ${key}`);
    }
  }

  async getStream(key: string, range?: ByteRange): Promise<Readable> {
    assertStorageKey(key);
    if (range) assertValidRange(range.start, range.end);
    try {
      const out = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Range: range ? `bytes=${range.start}-${range.end ?? ''}` : undefined,
        }),
      );
      return out.Body as Readable;
    } catch (err) {
      if (isNotFound(err)) throw new StorageObjectNotFoundError(key, { cause: err });
      throw wrapError(err, `getStream ${key}`);
    }
  }

  async download(key: string, destinationPath: string): Promise<void> {
    const body = await this.getStream(key);
    await mkdir(path.dirname(destinationPath), { recursive: true });
    try {
      await pipeline(body, createWriteStream(destinationPath));
    } catch (err) {
      await rm(destinationPath, { force: true }).catch(() => undefined);
      throw wrapError(err, `download ${key}`);
    }
  }

  // ---------------------------------------------------------------- writes

  async put(input: PutObjectInput): Promise<void> {
    assertStorageKey(input.key);
    assertValidMaxBytes(input.maxBytes);
    try {
      if (Buffer.isBuffer(input.body)) {
        if (input.maxBytes !== undefined && input.body.length > input.maxBytes) {
          throw new PayloadTooLargeError(input.maxBytes);
        }
        await this.client.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: input.key,
            Body: input.body,
            ContentType: input.contentType,
            CacheControl: input.cacheControl,
          }),
        );
        return;
      }
      const body =
        input.maxBytes === undefined
          ? input.body
          : input.body.pipe(new SizeLimitTransform(input.maxBytes));
      if (body !== input.body) input.body.on('error', (e) => body.destroy(e));
      await this.multipart(input.key, body, input.contentType, input.cacheControl);
    } catch (err) {
      throw wrapError(err, `put ${input.key}`);
    }
  }

  async upload(
    key: string,
    sourcePath: string,
    contentType: string,
    opts: { cacheControl?: string } = {},
  ): Promise<{ sizeBytes: number }> {
    assertStorageKey(key);
    const { size } = await stat(sourcePath);
    try {
      if (size <= SINGLE_PUT_THRESHOLD_BYTES) {
        await this.client.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: key,
            Body: createReadStream(sourcePath),
            ContentLength: size,
            ContentType: contentType,
            CacheControl: opts.cacheControl,
          }),
        );
      } else {
        await this.multipart(
          key,
          createReadStream(sourcePath),
          contentType,
          opts.cacheControl,
          size,
        );
      }
    } catch (err) {
      throw wrapError(err, `upload ${key}`);
    }
    return { sizeBytes: size };
  }

  async delete(key: string): Promise<void> {
    assertStorageKey(key);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (err) {
      if (isNotFound(err)) return;
      throw wrapError(err, `delete ${key}`);
    }
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertStoragePrefix(prefix);
    let deleted = 0;
    let token: string | undefined;
    try {
      do {
        const page = await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            Prefix: prefix,
            ContinuationToken: token,
            MaxKeys: DELETE_BATCH_SIZE,
          }),
        );
        const keys = (page.Contents ?? []).map((o) => o.Key).filter((k): k is string => !!k);
        if (keys.length > 0) {
          const result = await this.client.send(
            new DeleteObjectsCommand({
              Bucket: this.bucket,
              Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
            }),
          );
          if (result.Errors && result.Errors.length > 0) {
            const first = result.Errors[0];
            throw new Error(
              `${result.Errors.length} object(s) could not be deleted (${first.Code}: ${first.Message})`,
            );
          }
          deleted += keys.length;
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    } catch (err) {
      throw wrapError(err, `deletePrefix ${prefix}`);
    }
    return deleted;
  }

  // ---------------------------------------------------------------- internals

  private async multipart(
    key: string,
    body: Readable,
    contentType: string,
    cacheControl: string | undefined,
    knownSize?: number,
  ): Promise<void> {
    // keep the part count under S3's 10,000 limit for very large uploads
    const partSize = knownSize
      ? Math.max(MULTIPART_PART_BYTES, Math.ceil(knownSize / 9_000))
      : MULTIPART_PART_BYTES;
    const upload = new Upload({
      client: this.client,
      queueSize: MULTIPART_QUEUE_SIZE,
      partSize,
      leavePartsOnError: false,
      params: {
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: cacheControl,
      },
    });
    await upload.done();
  }
}

function wrapError(err: unknown, action: string): Error {
  if (err instanceof StorageError) return err;
  const status = httpStatus(err);
  const detail = `${errorName(err) || 'Error'}${status ? ` (HTTP ${status})` : ''}: ${(err as Error)?.message ?? err}`;
  return new StorageError('IO', `S3 ${action} failed: ${detail}`, { cause: err });
}

export function buildClientConfig(config: S3StorageConfig): S3ClientConfig {
  return {
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle ?? false,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // SDK >= 3.729 adds CRC32 checksums by default; that breaks presigned PUTs (the client would
    // have to send the checksum) and older S3-compatible servers.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 3,
  };
}

/** Base URL for public objects: CDN, else path-style / virtual-hosted bucket URL. */
export function computePublicBase(config: S3StorageConfig): string {
  if (config.cdnBaseUrl) return trimTrailingSlash(config.cdnBaseUrl);
  if (config.endpoint) {
    const endpoint = new URL(config.endpoint);
    const base = trimTrailingSlash(`${endpoint.origin}${endpoint.pathname}`);
    if (config.forcePathStyle) return `${base}/${config.bucket}`;
    return `${endpoint.protocol}//${config.bucket}.${endpoint.host}${trimTrailingSlash(endpoint.pathname)}`;
  }
  return `https://${config.bucket}.s3.${config.region}.amazonaws.com`;
}
