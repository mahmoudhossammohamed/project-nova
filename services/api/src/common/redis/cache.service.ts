import { Injectable, Logger } from '@nestjs/common';
import { TelemetryService } from '../telemetry';
import { RedisService } from './redis.service';

/**
 * Bump when the serialized shape of cached values changes incompatibly: every key moves to a new
 * prefix, so old replicas/new replicas never read each other's payloads during a rolling deploy and
 * stale shapes simply expire.
 */
export const CACHE_SCHEMA_VERSION = 1;

/** Fraction of the TTL that is randomised (±) so keys written together do not expire together. */
const TTL_JITTER = 0.1;

const NEGATIVE = { __novaNegative: 1 } as const;

export interface RememberOptions {
  /**
   * Cache "not found" (`undefined`) results for this many seconds. Protects the database from
   * repeated lookups of missing rows (deleted videos, typo'd handles). Default: not cached.
   */
  negativeTtlSeconds?: number;
}

/**
 * Small typed JSON cache-aside layer on top of Redis. See docs/architecture/CACHING.md.
 *
 * - Failures never break a request: reads degrade to a miss and writes/invalidations are logged
 *   (Redis is never a source of truth; every value can be rebuilt by its loader).
 * - `remember` coalesces concurrent misses for the same key within a process (single-flight), so a
 *   hot key expiring does not fan out into N identical database queries per replica.
 * - TTLs are jittered ±10% to avoid synchronized expiry ("thundering herd").
 * - Optional negative caching for missing values.
 * - Hit/miss/error counters per key namespace (`nova_cache_requests_total`).
 *
 * Keys are namespaced with `cache:v<version>:`. The namespace label is the first `:` segment of the
 * caller's key (e.g. `blocked`, `hashtags`).
 */
@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly requests;
  private readonly loadDuration;
  /** Overridable for deterministic tests. */
  random: () => number = Math.random;

  constructor(
    private readonly redis: RedisService,
    telemetry: TelemetryService,
  ) {
    this.requests = telemetry.counter(
      'nova_cache_requests_total',
      'Cache lookups by key namespace and result (hit, miss, negative_hit, error)',
      ['namespace', 'result'],
    );
    this.loadDuration = telemetry.histogram(
      'nova_cache_load_duration_seconds',
      'Duration of cache-miss loaders (source of truth reads) by key namespace',
      ['namespace'],
      [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    );
  }

  private k(key: string): string {
    return `cache:v${CACHE_SCHEMA_VERSION}:${key}`;
  }

  private ns(key: string): string {
    const i = key.indexOf(':');
    return i === -1 ? key : key.slice(0, i);
  }

  /** Applies ±10% jitter; never below 1 second. */
  jitteredTtl(ttlSeconds: number): number {
    const jitter = 1 + (this.random() * 2 - 1) * TTL_JITTER;
    return Math.max(1, Math.round(ttlSeconds * jitter));
  }

  private async read(
    key: string,
  ): Promise<{ found: boolean; value?: unknown; negative?: boolean }> {
    if (!this.redis.available) {
      this.requests.inc({ namespace: this.ns(key), result: 'error' });
      return { found: false };
    }
    try {
      const raw = await this.redis.client.get(this.k(key));
      if (raw === null) return { found: false };
      const value = JSON.parse(raw) as unknown;
      if (isNegative(value)) return { found: true, negative: true };
      return { found: true, value };
    } catch (err) {
      this.requests.inc({ namespace: this.ns(key), result: 'error' });
      this.logger.warn(`cache get failed for ${key}: ${(err as Error).message}`);
      return { found: false };
    }
  }

  async get<T>(key: string): Promise<T | undefined> {
    const res = await this.read(key);
    if (res.found) {
      this.requests.inc({ namespace: this.ns(key), result: res.negative ? 'negative_hit' : 'hit' });
    } else {
      this.requests.inc({ namespace: this.ns(key), result: 'miss' });
    }
    return res.negative ? undefined : (res.value as T | undefined);
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.write(key, value, this.jitteredTtl(ttlSeconds));
  }

  private async write(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (!this.redis.available) return;
    try {
      await this.redis.client.set(
        this.k(key),
        JSON.stringify(value),
        'EX',
        Math.max(1, ttlSeconds),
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

  /**
   * Returns the cached value or loads, stores and returns it. Concurrent callers for the same key in
   * this process share one loader call. `undefined` results are only cached when
   * `negativeTtlSeconds` is set. Loader errors propagate and are never cached.
   */
  async remember<T>(
    key: string,
    ttlSeconds: number,
    loader: () => Promise<T>,
    options: RememberOptions = {},
  ): Promise<T> {
    const namespace = this.ns(key);
    const cached = await this.read(key);
    if (cached.found) {
      this.requests.inc({ namespace, result: cached.negative ? 'negative_hit' : 'hit' });
      return (cached.negative ? undefined : cached.value) as T;
    }
    this.requests.inc({ namespace, result: 'miss' });

    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<T>;

    const load = (async () => {
      const stop = this.loadDuration.startTimer({ namespace });
      try {
        const value = await loader();
        if (value !== undefined) {
          await this.write(key, value, this.jitteredTtl(ttlSeconds));
        } else if (options.negativeTtlSeconds && options.negativeTtlSeconds > 0) {
          await this.write(key, NEGATIVE, this.jitteredTtl(options.negativeTtlSeconds));
        }
        return value;
      } finally {
        stop();
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, load);
    return load;
  }
}

function isNegative(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).__novaNegative === 1 &&
    Object.keys(value).length === 1
  );
}
