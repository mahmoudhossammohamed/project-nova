/**
 * Redis-backed security checks (attempt limits, one-time codes) answer `503` while Redis is down or
 * refusing commands. They never skip the check.
 */
import { Logger } from '@nestjs/common';
import type { ChainableCommander } from 'ioredis';
import { ApiException } from '../errors';
import type { RedisService } from './redis.service';

const logger = new Logger('FailClosed');

export async function failClosed<T>(redis: RedisService, run: () => Promise<T>): Promise<T> {
  if (!redis.available) throw ApiException.serviceUnavailable();
  try {
    return await run();
  } catch (err) {
    logger.warn(`Refusing the request, Redis failed: ${(err as Error).message}`);
    throw ApiException.serviceUnavailable();
  }
}

/** `exec()` that rejects when any command failed; ioredis only reports those inside the result. */
export async function execAll(pipeline: ChainableCommander): Promise<unknown[]> {
  const results = await pipeline.exec();
  if (!results) throw new Error('pipeline was not executed');
  return results.map(([err, value]) => {
    if (err) throw err;
    return value;
  });
}

/**
 * Attempt counters of a limit, read only while Redis also accepts writes: a full `noeviction` instance
 * still serves reads, and an attempt that cannot be counted must not be allowed.
 */
export function readAttemptCounters(redis: RedisService, ...keys: string[]): Promise<number[]> {
  return failClosed(redis, async () => {
    const pipeline = redis.client.pipeline().set('limits:write-probe', '1', 'PX', 1000);
    for (const key of keys) pipeline.get(key);
    const [, ...counts] = await execAll(pipeline);
    return counts.map((count) => Number(count ?? 0));
  });
}
