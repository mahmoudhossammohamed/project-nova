import { Injectable } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { RedisService } from '../redis/redis.service';

export interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}

/**
 * Atomic fixed-window counter with blocking:
 *  - INCR + PEXPIRE on the first hit of a window
 *  - when the limit is exceeded a block key is set for `blockMs`, the window counter is reset
 *    (so the next window starts clean once the block has expired) and further hits during the block
 *    are not counted.
 * Returns { totalHits, timeToExpire(ms), isBlocked(0|1), timeToBlockExpire(ms) }.
 */
const INCREMENT_SCRIPT = `
local hitsKey = KEYS[1]
local blockKey = KEYS[2]
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockMs = tonumber(ARGV[3])

local blocked = redis.call('PTTL', blockKey)
if blocked > 0 then
  return { limit + 1, blocked, 1, blocked }
end

local hits = redis.call('INCR', hitsKey)
if hits == 1 then
  redis.call('PEXPIRE', hitsKey, ttl)
end
local pttl = redis.call('PTTL', hitsKey)
if pttl < 0 then
  redis.call('PEXPIRE', hitsKey, ttl)
  pttl = ttl
end

if hits > limit then
  local block = blockMs
  if block <= 0 then block = pttl end
  redis.call('SET', blockKey, '1', 'PX', block)
  redis.call('DEL', hitsKey)
  return { hits, pttl, 1, block }
end
return { hits, pttl, 0, 0 }
`;

/** Redis-backed `ThrottlerStorage` shared by every API instance (ttl/blockDuration are milliseconds). */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redis: RedisService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const base = `throttle:${throttlerName}:${key}`;
    const result = (await this.redis.client.eval(
      INCREMENT_SCRIPT,
      2,
      `${base}:hits`,
      `${base}:block`,
      String(ttl),
      String(limit),
      String(blockDuration),
    )) as [number, number, number, number];
    const [totalHits, ttlMs, blocked, blockMs] = result;
    return {
      totalHits,
      timeToExpire: Math.ceil(ttlMs / 1000),
      isBlocked: blocked === 1,
      timeToBlockExpire: Math.ceil(blockMs / 1000),
    };
  }
}
