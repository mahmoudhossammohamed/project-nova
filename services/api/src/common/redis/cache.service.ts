import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from './redis.service';

/**
 * Small typed JSON cache on top of Redis. Failures never break a request: reads degrade to a miss
 * and writes/invalidations are logged. Keys are namespaced with `cache:`.
 *
 * ```ts
 * const user = await cache.remember(`user:${id}`, 30, () => this.loadUser(id));
 * await cache.del(`user:${id}`);
 * ```
 */
@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);

  constructor(private readonly redis: RedisService) {}

  private k(key: string): string {
    return `cache:${key}`;
  }

  async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = await this.redis.client.get(this.k(key));
      return raw === null ? undefined : (JSON.parse(raw) as T);
    } catch (err) {
      this.logger.warn(`cache get failed for ${key}: ${(err as Error).message}`);
      return undefined;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.client.set(
        this.k(key),
        JSON.stringify(value),
        'EX',
        Math.max(1, Math.ceil(ttlSeconds)),
      );
    } catch (err) {
      this.logger.warn(`cache set failed for ${key}: ${(err as Error).message}`);
    }
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.redis.client.del(...keys.map((k) => this.k(k)));
    } catch (err) {
      this.logger.warn(`cache del failed: ${(err as Error).message}`);
    }
  }

  /** Returns the cached value or loads, stores and returns it. `undefined` results are not cached. */
  async remember<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
    const hit = await this.get<T>(key);
    if (hit !== undefined) return hit;
    const value = await loader();
    if (value !== undefined) await this.set(key, value, ttlSeconds);
    return value;
  }
}
