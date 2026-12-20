import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, type Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isPrivateKey } from '@nova/shared-contracts';
import { contentTypeFromKey } from './content-types';
import {
  InvalidStorageKeyError,
  PayloadTooLargeError,
  StorageError,
  StorageObjectNotFoundError,
} from './errors';
import { assertStorageKey, assertStoragePrefix, encodeKeyPath, trimTrailingSlash } from './keys';
import { buildLocalTokenQuery } from './local-signing';
import {
  assertValidExpiry,
  assertValidMaxBytes,
  assertValidRange,
  MAX_READ_RANGE_BYTES,
  SizeLimitTransform,
} from './stream-utils';
import type {
  ByteRange,
  LocalStorageConfig,
  ObjectHead,
  PutObjectInput,
  SignedUpload,
  StorageProvider,
} from './types';

const META_DIR = '.nova-meta';
const TMP_DIR = '.nova-tmp';
const DEFAULT_READ_TTL_SECONDS = 15 * 60;
const MAX_TTL_SECONDS = 7 * 24 * 3600;

export interface LocalObjectMetadata {
  sizeBytes: number;
  contentType: string;
  cacheControl?: string;
  etag: string;
  lastModified: Date;
}

interface Sidecar {
  contentType: string;
  cacheControl?: string;
}

export interface LocalStorageProviderOptions {
  /** Clock override (ms since epoch) for deterministic tests. */
  now?: () => number;
}

const isInside = (root: string, candidate: string): boolean =>
  candidate === root || candidate.startsWith(root + path.sep);

const isEnoent = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT';

/**
 * Filesystem provider for development/small single-node deployments.
 *
 * Layout under `rootDir` (shared volume between API and worker):
 *   <key>                         object bytes (key segments never start with "." – see assertStorageKey)
 *   .nova-meta/<key>.json         sidecar `{ contentType, cacheControl }` (authoritative content type;
 *                                 falls back to the extension when absent, e.g. files copied by hand)
 *   .nova-tmp/<uuid>.part         in-flight writes; renamed into place so readers never see partial objects
 */
export class LocalStorageProvider implements StorageProvider {
  readonly name = 'local' as const;
  private readonly rootDir: string;
  private readonly apiBase: string;
  private readonly cdnBase?: string;
  private readonly secret: string;
  private readonly now: () => number;
  private realRoot?: Promise<string>;

  constructor(config: LocalStorageConfig, options: LocalStorageProviderOptions = {}) {
    if (!path.isAbsolute(config.rootDir)) {
      throw new StorageError('CONFIG', 'LocalStorageConfig.rootDir must be an absolute path');
    }
    if (!config.signingSecret) {
      throw new StorageError('CONFIG', 'LocalStorageConfig.signingSecret must not be empty');
    }
    this.rootDir = path.resolve(config.rootDir);
    this.apiBase = trimTrailingSlash(config.apiPublicUrl);
    this.cdnBase = config.cdnBaseUrl ? trimTrailingSlash(config.cdnBaseUrl) : undefined;
    this.secret = config.signingSecret;
    this.now = options.now ?? Date.now;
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
    if (input.sizeBytes === undefined) throw new RangeError('sizeBytes is required');
    const exp = Math.floor(this.now() / 1000) + Math.ceil(input.expiresInSeconds);
    const query = buildLocalTokenQuery(
      {
        method: 'PUT',
        key: input.key,
        exp,
        contentType: input.contentType,
        maxBytes: input.sizeBytes,
      },
      this.secret,
    );
    return {
      url: `${this.apiBase}/api/v1/storage/local/${encodeKeyPath(input.key)}?${query}`,
      method: 'PUT',
      headers: { 'Content-Type': input.contentType },
      expiresAt: new Date(exp * 1000),
    };
  }

  async createReadUrl(key: string, opts: { expiresInSeconds: number }): Promise<string> {
    assertStorageKey(key);
    assertValidExpiry(opts.expiresInSeconds, MAX_TTL_SECONDS);
    const exp = Math.floor(this.now() / 1000) + Math.ceil(opts.expiresInSeconds);
    const query = buildLocalTokenQuery({ method: 'GET', key, exp }, this.secret);
    return `${this.apiBase}/api/v1/media/${encodeKeyPath(key)}?${query}`;
  }

  async createPrefixReadUrl(
    prefix: string,
    entryKey: string,
    opts: { expiresInSeconds: number },
  ): Promise<string> {
    assertStoragePrefix(prefix);
    assertStorageKey(entryKey);
    if (!entryKey.startsWith(prefix)) {
      throw new InvalidStorageKeyError('entry key must be located under the prefix');
    }
    assertValidExpiry(opts.expiresInSeconds, MAX_TTL_SECONDS);
    const exp = Math.floor(this.now() / 1000) + Math.ceil(opts.expiresInSeconds);
    const query = buildLocalTokenQuery({ method: 'GET', prefix, exp }, this.secret);
    return `${this.apiBase}/api/v1/media/${encodeKeyPath(entryKey)}?${query}`;
  }

  getPublicUrl(key: string): string {
    assertStorageKey(key);
    if (isPrivateKey(key)) throw new InvalidStorageKeyError('private keys have no public URL');
    return `${this.cdnBase ?? `${this.apiBase}/api/v1/media`}/${encodeKeyPath(key)}`;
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
    const found = await this.statObject(key);
    if (!found) return { exists: false };
    const meta = await this.metadataFor(key, found.stats);
    return {
      exists: true,
      sizeBytes: meta.sizeBytes,
      contentType: meta.contentType,
      etag: meta.etag,
      lastModified: meta.lastModified,
    };
  }

  /** Full metadata (including cache policy) for the API media controller; `null` when missing. */
  async getMetadata(key: string): Promise<LocalObjectMetadata | null> {
    const found = await this.statObject(key);
    return found ? this.metadataFor(key, found.stats) : null;
  }

  async readRange(key: string, start: number, endInclusive: number): Promise<Buffer> {
    assertValidRange(start, endInclusive);
    if (endInclusive - start + 1 > MAX_READ_RANGE_BYTES) {
      throw new RangeError(`readRange is limited to ${MAX_READ_RANGE_BYTES} bytes`);
    }
    const found = await this.statObject(key);
    if (!found) throw new StorageObjectNotFoundError(key);
    if (start >= found.stats.size) return Buffer.alloc(0);
    const length = Math.min(endInclusive, found.stats.size - 1) - start + 1;
    const handle = await fs.open(found.realPath, 'r');
    try {
      const buffer = Buffer.alloc(length);
      let offset = 0;
      while (offset < length) {
        const { bytesRead } = await handle.read(buffer, offset, length - offset, start + offset);
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      return offset === length ? buffer : buffer.subarray(0, offset);
    } finally {
      await handle.close();
    }
  }

  async getStream(key: string, range?: ByteRange): Promise<Readable> {
    if (range) assertValidRange(range.start, range.end);
    const found = await this.statObject(key);
    if (!found) throw new StorageObjectNotFoundError(key);
    return createReadStream(found.realPath, range ? { start: range.start, end: range.end } : {});
  }

  async download(key: string, destinationPath: string): Promise<void> {
    const found = await this.statObject(key);
    if (!found) throw new StorageObjectNotFoundError(key);
    await fs.mkdir(path.dirname(destinationPath), { recursive: true });
    await fs.copyFile(found.realPath, destinationPath);
  }

  // ---------------------------------------------------------------- writes

  async put(input: PutObjectInput): Promise<void> {
    assertValidMaxBytes(input.maxBytes);
    const source = Buffer.isBuffer(input.body) ? Readable.from([input.body]) : input.body;
    await this.writeAtomic(
      input.key,
      source,
      { contentType: input.contentType, cacheControl: input.cacheControl },
      input.maxBytes,
    );
  }

  async upload(
    key: string,
    sourcePath: string,
    contentType: string,
    opts: { cacheControl?: string } = {},
  ): Promise<{ sizeBytes: number }> {
    const size = await this.writeAtomic(key, createReadStream(sourcePath), {
      contentType,
      cacheControl: opts.cacheControl,
    });
    return { sizeBytes: size };
  }

  async delete(key: string): Promise<void> {
    const dataPath = await this.keyToPath(key);
    await Promise.all([
      fs.rm(dataPath, { force: true }),
      fs.rm(this.sidecarPath(key), { force: true }),
    ]);
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertStoragePrefix(prefix);
    const root = await this.getRealRoot();
    const dir = path.join(root, ...prefix.slice(0, -1).split('/'));
    const metaDir = path.join(root, META_DIR, ...prefix.slice(0, -1).split('/'));
    let deleted = 0;
    const stats = await fs.lstat(dir).catch((err) => (isEnoent(err) ? null : Promise.reject(err)));
    if (stats?.isDirectory()) {
      const realDir = await fs.realpath(dir);
      if (!isInside(root, realDir)) throw new InvalidStorageKeyError('prefix escapes storage root');
      deleted = await countFiles(realDir);
      await fs.rm(realDir, { recursive: true, force: true });
    } else if (stats) {
      // a plain file or symlink squatting on the prefix path: remove only the entry itself
      await fs.rm(dir, { force: true });
    }
    await fs.rm(metaDir, { recursive: true, force: true });
    return deleted;
  }

  // ---------------------------------------------------------------- internals

  private getRealRoot(): Promise<string> {
    this.realRoot ??= fs
      .mkdir(this.rootDir, { recursive: true })
      .then(() => fs.realpath(this.rootDir))
      .catch((err) => {
        this.realRoot = undefined;
        throw err;
      });
    return this.realRoot;
  }

  /** Lexical path of the key inside the real root (containment re-checked; symlinks checked by callers). */
  private async keyToPath(key: string): Promise<string> {
    assertStorageKey(key);
    const root = await this.getRealRoot();
    const resolved = path.resolve(root, ...key.split('/'));
    if (!isInside(root, resolved) || resolved === root) {
      throw new InvalidStorageKeyError('key resolves outside the storage root');
    }
    return resolved;
  }

  private sidecarPath(key: string): string {
    return path.join(this.rootDir, META_DIR, ...`${key}.json`.split('/'));
  }

  private async statObject(key: string): Promise<{ realPath: string; stats: Stats } | null> {
    const candidate = await this.keyToPath(key);
    const root = await this.getRealRoot();
    let realPath: string;
    try {
      realPath = await fs.realpath(candidate);
    } catch (err) {
      if (isEnoent(err) || (err as NodeJS.ErrnoException).code === 'ENOTDIR') return null;
      throw err;
    }
    // a symlink pointing outside the root must never be readable through the provider
    if (!isInside(root, realPath)) return null;
    const stats = await fs.stat(realPath);
    return stats.isFile() ? { realPath, stats } : null;
  }

  private async readSidecar(key: string): Promise<Sidecar | null> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.sidecarPath(key), 'utf8')) as Sidecar;
      return typeof parsed.contentType === 'string' ? parsed : null;
    } catch {
      return null;
    }
  }

  private async metadataFor(key: string, stats: Stats): Promise<LocalObjectMetadata> {
    const sidecar = await this.readSidecar(key);
    const etag = `"${createHash('sha1')
      .update(`${stats.size}:${Math.trunc(stats.mtimeMs)}:${stats.ino}`)
      .digest('hex')
      .slice(0, 24)}"`;
    return {
      sizeBytes: stats.size,
      contentType: sidecar?.contentType ?? contentTypeFromKey(key),
      cacheControl: sidecar?.cacheControl,
      etag,
      lastModified: stats.mtime,
    };
  }

  /** Streams `source` to a temp file, then publishes data + sidecar with `rename` (atomic). */
  private async writeAtomic(
    key: string,
    source: Readable,
    sidecar: Sidecar,
    maxBytes?: number,
  ): Promise<number> {
    let tmpPath: string | undefined;
    try {
      const target = await this.keyToPath(key);
      const root = await this.getRealRoot();
      const targetDir = path.dirname(target);
      await fs.mkdir(targetDir, { recursive: true });
      if (!isInside(root, await fs.realpath(targetDir))) {
        throw new InvalidStorageKeyError('key resolves outside the storage root');
      }
      const existing = await fs.lstat(target).catch(() => null);
      if (existing?.isDirectory()) throw new InvalidStorageKeyError('key addresses a directory');

      await fs.mkdir(path.join(root, TMP_DIR), { recursive: true });
      tmpPath = path.join(root, TMP_DIR, `${randomUUID()}.part`);
      const limiter = new SizeLimitTransform(maxBytes ?? Number.MAX_SAFE_INTEGER);
      await pipeline(source, limiter, createWriteStream(tmpPath, { flags: 'wx', mode: 0o640 }));

      await this.writeSidecar(key, sidecar);
      await fs.rename(tmpPath, target);
      tmpPath = undefined;
      return limiter.bytes;
    } catch (err) {
      source.destroy();
      if (tmpPath) await fs.rm(tmpPath, { force: true }).catch(() => undefined);
      if (err instanceof PayloadTooLargeError || err instanceof StorageError) throw err;
      throw new StorageError('IO', `Failed to write ${key}: ${(err as Error).message}`, {
        cause: err,
      });
    }
  }

  private async writeSidecar(key: string, sidecar: Sidecar): Promise<void> {
    const file = this.sidecarPath(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${randomUUID()}.tmp`;
    const payload: Sidecar = { contentType: sidecar.contentType };
    if (sidecar.cacheControl) payload.cacheControl = sidecar.cacheControl;
    await fs.writeFile(tmp, JSON.stringify(payload), { mode: 0o640 });
    await fs.rename(tmp, file);
  }
}

async function countFiles(dir: string): Promise<number> {
  let count = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) count += await countFiles(path.join(dir, entry.name));
    else count += 1;
  }
  return count;
}
