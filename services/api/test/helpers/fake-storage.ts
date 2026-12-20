import { Readable } from 'node:stream';
import { isPrivateKey } from '@nova/shared-contracts';
import type { ObjectHead, PutObjectInput, SignedUpload, StorageProvider } from '@nova/storage';

/** In-memory `StorageProvider` for tests: no disk, no network, records every deletion. */
export class InMemoryStorageProvider implements StorageProvider {
  readonly name = 'local' as const;
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();
  readonly deletedKeys: string[] = [];
  readonly deletedPrefixes: string[] = [];
  /** Make every `deletePrefix` / `delete` fail (best-effort cleanup must not break the caller). */
  failDeletes = false;

  seed(key: string, body: Buffer | string = 'x', contentType = 'application/octet-stream'): void {
    this.objects.set(key, { body: Buffer.from(body), contentType });
  }

  keys(prefix = ''): string[] {
    return [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
  }

  createUploadUrl(input: { key: string; contentType: string }): Promise<SignedUpload> {
    return Promise.resolve({
      url: `http://storage.test/upload/${input.key}`,
      method: 'PUT',
      headers: { 'Content-Type': input.contentType },
      expiresAt: new Date(Date.now() + 60_000),
    });
  }

  createReadUrl(key: string): Promise<string> {
    return Promise.resolve(`http://storage.test/signed/${key}?sig=test`);
  }

  createPrefixReadUrl(prefix: string, entryKey: string): Promise<string> {
    return Promise.resolve(`http://storage.test/signed/${entryKey}?prefix=${prefix}&sig=test`);
  }

  getPublicUrl(key: string): string {
    return `http://cdn.test/${key}`;
  }

  getUrl(key: string): Promise<string> {
    return isPrivateKey(key) ? this.createReadUrl(key) : Promise.resolve(this.getPublicUrl(key));
  }

  head(key: string): Promise<ObjectHead> {
    const object = this.objects.get(key);
    return Promise.resolve(
      object
        ? { exists: true, sizeBytes: object.body.length, contentType: object.contentType }
        : { exists: false },
    );
  }

  readRange(key: string, start: number, endInclusive: number): Promise<Buffer> {
    const object = this.objects.get(key);
    if (!object) return Promise.reject(new Error(`missing ${key}`));
    return Promise.resolve(object.body.subarray(start, endInclusive + 1));
  }

  getStream(key: string): Promise<Readable> {
    const object = this.objects.get(key);
    if (!object) return Promise.reject(new Error(`missing ${key}`));
    return Promise.resolve(Readable.from(object.body));
  }

  download(): Promise<void> {
    return Promise.reject(new Error('not supported by the in-memory provider'));
  }

  async put(input: PutObjectInput): Promise<void> {
    const chunks: Buffer[] = [];
    if (Buffer.isBuffer(input.body)) chunks.push(input.body);
    else for await (const chunk of input.body) chunks.push(Buffer.from(chunk as Buffer));
    this.objects.set(input.key, { body: Buffer.concat(chunks), contentType: input.contentType });
  }

  upload(): Promise<{ sizeBytes: number }> {
    return Promise.reject(new Error('not supported by the in-memory provider'));
  }

  delete(key: string): Promise<void> {
    if (this.failDeletes) return Promise.reject(new Error('storage unavailable'));
    this.deletedKeys.push(key);
    this.objects.delete(key);
    return Promise.resolve();
  }

  deletePrefix(prefix: string): Promise<number> {
    if (this.failDeletes) return Promise.reject(new Error('storage unavailable'));
    this.deletedPrefixes.push(prefix);
    let count = 0;
    for (const key of [...this.objects.keys()]) {
      if (key.startsWith(prefix)) {
        this.objects.delete(key);
        count += 1;
      }
    }
    return Promise.resolve(count);
  }
}
