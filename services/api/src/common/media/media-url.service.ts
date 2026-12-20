import { Inject, Injectable } from '@nestjs/common';
import { isPrivateKey } from '@nova/shared-contracts';
import type { StorageProvider } from '@nova/storage';
import { AppConfigService } from '../../config';
import { STORAGE_PROVIDER } from './storage.constants';

/**
 * Turns storage keys (`avatars/<userId>/…`, `videos/<id>/thumb.jpg`, …) into absolute URLs:
 * public keys → stable public/CDN URL, private keys (`chat/`, `verification/`, …) → signed URL with a
 * short TTL (`MEDIA_URL_TTL_SECONDS`). Never store or return raw keys in API responses; use this service.
 */
@Injectable()
export class MediaUrlService {
  constructor(
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly config: AppConfigService,
  ) {}

  /** `null`/empty keys resolve to `null`. */
  async url(key: string | null | undefined, expiresInSeconds?: number): Promise<string | null> {
    if (!key) return null;
    if (!isPrivateKey(key)) return this.storage.getPublicUrl(key);
    return this.storage.getUrl(key, {
      expiresInSeconds: expiresInSeconds ?? this.config.mediaUrlTtlSeconds,
    });
  }

  /** Resolves many keys at once (de-duplicated); the map is keyed by the original key. */
  async urls(keys: Array<string | null | undefined>): Promise<Map<string, string>> {
    const unique = [...new Set(keys.filter((k): k is string => !!k))];
    const resolved = await Promise.all(
      unique.map(async (key) => [key, await this.url(key)] as const),
    );
    return new Map(resolved.filter((entry): entry is [string, string] => entry[1] !== null));
  }

  /** Time-limited access to every object under `prefix` (HLS of non-public videos). */
  prefixReadUrl(prefix: string, entryKey: string, expiresInSeconds?: number): Promise<string> {
    return this.storage.createPrefixReadUrl(prefix, entryKey, {
      expiresInSeconds: expiresInSeconds ?? this.config.mediaUrlTtlSeconds,
    });
  }
}
