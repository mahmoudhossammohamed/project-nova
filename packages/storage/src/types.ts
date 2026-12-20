import type { Readable } from 'node:stream';

export type StorageProviderName = 'local' | 's3';

export interface SignedUpload {
  url: string;
  method: 'PUT';
  /** Headers the client MUST send with the upload request (e.g. Content-Type). */
  headers: Record<string, string>;
  expiresAt: Date;
}

export type ObjectHead =
  | { exists: false }
  | { exists: true; sizeBytes: number; contentType?: string; etag?: string; lastModified?: Date };

/** Inclusive byte range; `end` omitted means "until the end of the object". */
export interface ByteRange {
  start: number;
  end?: number;
}

export interface PutObjectInput {
  key: string;
  body: Buffer | Readable;
  contentType: string;
  cacheControl?: string;
  /** Abort with `PayloadTooLargeError` (and store nothing) when the body exceeds this many bytes. */
  maxBytes?: number;
}

/**
 * Storage abstraction shared by the API (signing, HEAD, delete) and the video worker
 * (download sources, upload renditions). Keys are validated with `assertSafeKey` by every method.
 */
export interface StorageProvider {
  readonly name: StorageProviderName;

  /** Signed, time-limited direct upload (browser/mobile → storage). */
  createUploadUrl(input: {
    key: string;
    contentType: string;
    sizeBytes: number;
    expiresInSeconds: number;
  }): Promise<SignedUpload>;

  /** Time-limited signed GET for a single object (private media). */
  createReadUrl(key: string, opts: { expiresInSeconds: number }): Promise<string>;

  /**
   * Time-limited access token for every object under a prefix (used for HLS playlists/segments of
   * non-public videos). Providers that cannot sign prefixes return a signed URL for `entryKey`.
   */
  createPrefixReadUrl(
    prefix: string,
    entryKey: string,
    opts: { expiresInSeconds: number },
  ): Promise<string>;

  /** Stable public URL (CDN or bucket endpoint). Only valid for non-private keys. */
  getPublicUrl(key: string): string;

  /** Public URL for public keys, signed URL for private keys (`isPrivateKey`). */
  getUrl(key: string, opts?: { expiresInSeconds?: number }): Promise<string>;

  head(key: string): Promise<ObjectHead>;
  /** Inclusive byte range, used for magic-byte sniffing after upload. */
  readRange(key: string, start: number, endInclusive: number): Promise<Buffer>;
  /** Streams an object (optionally only a byte range, for HTTP Range requests). */
  getStream(key: string, range?: ByteRange): Promise<Readable>;
  download(key: string, destinationPath: string): Promise<void>;
  put(input: PutObjectInput): Promise<void>;
  upload(
    key: string,
    sourcePath: string,
    contentType: string,
    opts?: { cacheControl?: string },
  ): Promise<{ sizeBytes: number }>;
  delete(key: string): Promise<void>;
  /** Deletes every object whose key starts with `prefix`; returns the number of deleted objects. */
  deletePrefix(prefix: string): Promise<number>;
}

export interface LocalStorageConfig {
  provider: 'local';
  /** Absolute directory that holds objects (shared volume between API and worker). */
  rootDir: string;
  /** Public base of the API, e.g. http://localhost:3000 – used to build /api/v1/media and /api/v1/storage/local URLs. */
  apiPublicUrl: string;
  /** HMAC secret for signed URLs (MEDIA_SIGNING_SECRET). */
  signingSecret: string;
  /** Optional CDN/proxy in front of `{apiPublicUrl}/api/v1/media`; public keys map to `{cdnBaseUrl}/<key>`. */
  cdnBaseUrl?: string;
}

export interface S3StorageConfig {
  provider: 's3';
  bucket: string;
  region: string;
  endpoint?: string; // MinIO / R2 / other S3-compatible
  forcePathStyle?: boolean;
  accessKeyId: string;
  secretAccessKey: string;
  /** Base URL (CDN) for public objects; falls back to the bucket endpoint. */
  cdnBaseUrl?: string;
}

export type StorageConfig = LocalStorageConfig | S3StorageConfig;
