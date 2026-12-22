import { TelemetryService } from '../telemetry';
import { CACHE_SCHEMA_VERSION, CacheService } from './cache.service';
import type { RedisService } from './redis.service';

function fakeRedis() {
  const store = new Map<string, { value: string; ttl: number }>();
  let failing = false;
  const client = {
    get: jest.fn(async (k: string) => {
      if (failing) throw new Error('ECONNREFUSED');
      return store.get(k)?.value ?? null;
    }),
    set: jest.fn(async (k: string, v: string, _ex: string, ttl: number) => {
      if (failing) throw new Error('ECONNREFUSED');
      store.set(k, { value: v, ttl });
      return 'OK';
    }),
    del: jest.fn(async (...keys: string[]) => {
      if (failing) throw new Error('ECONNREFUSED');
      keys.forEach((k) => store.delete(k));
      return keys.length;
    }),
  };
  const service = { client, available: true };
  return {
    service: service as unknown as RedisService,
    client,
    store,
    fail: (on: boolean) => (failing = on),
    disconnect: (down: boolean) => (service.available = !down),
  };
}

async function counterValue(telemetry: TelemetryService, result: string): Promise<number> {
  const metric = await telemetry.registry.getSingleMetric('nova_cache_requests_total')?.get();
  return metric?.values.find((v) => v.labels.result === result)?.value ?? 0;
}

describe('CacheService', () => {
  let redis: ReturnType<typeof fakeRedis>;
  let telemetry: TelemetryService;
  let cache: CacheService;

  beforeEach(() => {
    redis = fakeRedis();
    telemetry = new TelemetryService();
    cache = new CacheService(redis.service, telemetry);
    cache.random = () => 0.5; // zero jitter
  });

  it('stores values under a versioned key and serves hits', async () => {
    const loader = jest.fn(async () => ({ id: 'a' }));
    await expect(cache.remember('user:a', 30, loader)).resolves.toEqual({ id: 'a' });
    await expect(cache.remember('user:a', 30, loader)).resolves.toEqual({ id: 'a' });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(redis.store.has(`cache:v${CACHE_SCHEMA_VERSION}:user:a`)).toBe(true);
    expect(await counterValue(telemetry, 'hit')).toBe(1);
    expect(await counterValue(telemetry, 'miss')).toBe(1);
  });

  it('coalesces concurrent misses into one loader call (stampede protection)', async () => {
    let release!: (v: number) => void;
    const loader = jest.fn(() => new Promise<number>((resolve) => (release = resolve)));
    const calls = Array.from({ length: 20 }, () => cache.remember('hot:1', 30, loader));
    await new Promise((r) => setImmediate(r));
    release(7);
    await expect(Promise.all(calls)).resolves.toEqual(Array(20).fill(7));
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('does not cache loader errors and lets the next call retry', async () => {
    const loader = jest
      .fn<Promise<number>, []>()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce(1);
    await expect(cache.remember('k:1', 30, loader)).rejects.toThrow('db down');
    await expect(cache.remember('k:1', 30, loader)).resolves.toBe(1);
  });

  it('caches undefined only when negative caching is requested', async () => {
    const loader = jest.fn(async () => undefined);
    await cache.remember('video:missing', 30, loader);
    await cache.remember('video:missing', 30, loader);
    expect(loader).toHaveBeenCalledTimes(2);

    await cache.remember('video:gone', 30, loader, { negativeTtlSeconds: 5 });
    await expect(cache.remember('video:gone', 30, loader, { negativeTtlSeconds: 5 })).resolves.toBe(
      undefined,
    );
    expect(loader).toHaveBeenCalledTimes(3);
    expect(redis.store.get(`cache:v${CACHE_SCHEMA_VERSION}:video:gone`)?.ttl).toBe(5);
    expect(await cache.get('video:gone')).toBeUndefined();
    expect(await counterValue(telemetry, 'negative_hit')).toBe(2);
  });

  it('jitters TTLs within ±10%', () => {
    cache.random = () => 0;
    expect(cache.jitteredTtl(100)).toBe(90);
    cache.random = () => 0.999999;
    expect(cache.jitteredTtl(100)).toBe(110);
    expect(cache.jitteredTtl(0)).toBe(1);
  });

  it('degrades to the loader when Redis is down', async () => {
    redis.fail(true);
    await expect(cache.remember('k:2', 30, async () => 'fresh')).resolves.toBe('fresh');
    await expect(cache.get('k:2')).resolves.toBeUndefined();
    await expect(cache.del('k:2')).resolves.toBeUndefined();
    expect(await counterValue(telemetry, 'error')).toBe(2);
  });

  it('skips Redis entirely while the connection is known to be down', async () => {
    redis.disconnect(true);
    await expect(cache.remember('k:3', 30, async () => 'fresh')).resolves.toBe('fresh');
    expect(redis.client.get).not.toHaveBeenCalled();
    expect(redis.client.set).not.toHaveBeenCalled();
    expect(await counterValue(telemetry, 'error')).toBe(1);
  });
});
