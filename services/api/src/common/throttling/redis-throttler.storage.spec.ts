import type { RedisService } from '../redis/redis.service';
import { RedisThrottlerStorage } from './redis-throttler.storage';

function storage(options: { available?: boolean; evalImpl?: () => Promise<unknown> } = {}) {
  const evalFn = jest.fn(options.evalImpl ?? (async () => [1, 60_000, 0, 0]));
  const redis = { available: options.available ?? true, client: { eval: evalFn } };
  const store = new RedisThrottlerStorage(redis as unknown as RedisService);
  let now = 1_000_000;
  store.now = () => now;
  return { store, evalFn, redis, advance: (ms: number) => (now += ms) };
}

describe('RedisThrottlerStorage', () => {
  it('counts in Redis while it is available', async () => {
    const { store, evalFn } = storage({ evalImpl: async () => [3, 30_000, 0, 0] });
    await expect(store.increment('ip', 60_000, 10, 0, 'default')).resolves.toEqual({
      totalHits: 3,
      timeToExpire: 30,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    expect(evalFn).toHaveBeenCalledTimes(1);
  });

  it('enforces the limit in memory while Redis is down, without calling Redis', async () => {
    const { store, evalFn, advance } = storage({ available: false });
    for (let i = 1; i <= 3; i++) {
      const r = await store.increment('ip', 60_000, 3, 0, 'default');
      expect(r).toMatchObject({ totalHits: i, isBlocked: false });
    }
    await expect(store.increment('ip', 60_000, 3, 0, 'default')).resolves.toMatchObject({
      totalHits: 4,
      isBlocked: true,
    });
    // blocked until the window (blockDuration 0 → remaining window) elapses
    advance(30_000);
    await expect(store.increment('ip', 60_000, 3, 0, 'default')).resolves.toMatchObject({
      isBlocked: true,
    });
    advance(30_001);
    await expect(store.increment('ip', 60_000, 3, 0, 'default')).resolves.toMatchObject({
      totalHits: 1,
      isBlocked: false,
    });
    expect(evalFn).not.toHaveBeenCalled();
  });

  it('keeps separate windows per throttler and key', async () => {
    const { store } = storage({ available: false });
    await store.increment('a', 60_000, 1, 0, 'default');
    await expect(store.increment('a', 60_000, 1, 0, 'auth')).resolves.toMatchObject({
      isBlocked: false,
    });
    await expect(store.increment('b', 60_000, 1, 0, 'default')).resolves.toMatchObject({
      isBlocked: false,
    });
  });

  it('falls back to memory when a Redis command fails instead of failing the request', async () => {
    const { store } = storage({
      evalImpl: async () => {
        throw new Error('Reached the max retries per request limit');
      },
    });
    await expect(store.increment('ip', 60_000, 5, 0, 'default')).resolves.toMatchObject({
      totalHits: 1,
      isBlocked: false,
    });
  });
});
