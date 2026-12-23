import { Injectable, Logger } from '@nestjs/common';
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

/** Upper bound of keys kept by the in-memory fallback (one per client IP/user and throttler). */
const MEMORY_FALLBACK_MAX_KEYS = 50_000;

interface MemoryWindow {
  hits: number;
  windowEndsAt: number;
  blockedUntil: number;
}

/**
 * Redis-backed `ThrottlerStorage` shared by every API instance (ttl/blockDuration are milliseconds).
 *
 * Fails open *with a limit*: while Redis is unavailable (or a command fails) counting moves to a
 * per-process in-memory window with the same semantics. Limits then apply per replica rather than
 * globally (N replicas ≈ N× the configured limit), which keeps the API serving during a Redis outage
 * without dropping abuse protection entirely. Fallback windows are discarded once Redis is back.
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly memory = new Map<string, MemoryWindow>();
  /** Injected for tests. */
  now: () => number = Date.now;

  constructor(private readonly redis: RedisService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const base = `throttle:${throttlerName}:${key}`;
    if (!this.redis.available) return this.incrementInMemory(base, ttl, limit, blockDuration);
    let result: [number, number, number, number];
    try {
      result = (await this.redis.client.eval(
        INCREMENT_SCRIPT,
        2,
        `${base}:hits`,
        `${base}:block`,
        String(ttl),
        String(limit),
        String(blockDuration),
      )) as [number, number, number, number];
    } catch (err) {
      this.logger.warn(`Redis throttling unavailable, using in-memory window: ${String(err)}`);
      return this.incrementInMemory(base, ttl, limit, blockDuration);
    }
    if (this.memory.size > 0) this.memory.clear();
    const [totalHits, ttlMs, blocked, blockMs] = result;
    return {
      totalHits,
      timeToExpire: Math.ceil(ttlMs / 1000),
      isBlocked: blocked === 1,
      timeToBlockExpire: Math.ceil(blockMs / 1000),
    };
  }

  /** Same fixed-window + block semantics as {@link INCREMENT_SCRIPT}, local to this process. */
  incrementInMemory(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
  ): ThrottlerStorageRecord {
    const now = this.now();
    let entry = this.memory.get(key);
    if (entry && entry.blockedUntil > now) {
      const blockMs = entry.blockedUntil - now;
      return {
        totalHits: limit + 1,
        timeToExpire: Math.ceil(blockMs / 1000),
        isBlocked: true,
        timeToBlockExpire: Math.ceil(blockMs / 1000),
      };
    }
    if (!entry || entry.windowEndsAt <= now) {
      if (!entry && this.memory.size >= MEMORY_FALLBACK_MAX_KEYS) this.prune(now);
      entry = { hits: 0, windowEndsAt: now + ttl, blockedUntil: 0 };
      this.memory.set(key, entry);
    }
    entry.hits += 1;
    const ttlMs = entry.windowEndsAt - now;
    if (entry.hits > limit) {
      const block = blockDuration > 0 ? blockDuration : ttlMs;
      const totalHits = entry.hits;
      entry.blockedUntil = now + block;
      entry.hits = 0;
      entry.windowEndsAt = now;
      return {
        totalHits,
        timeToExpire: Math.ceil(ttlMs / 1000),
        isBlocked: true,
        timeToBlockExpire: Math.ceil(block / 1000),
      };
    }
    return {
      totalHits: entry.hits,
      timeToExpire: Math.ceil(ttlMs / 1000),
      isBlocked: false,
      timeToBlockExpire: 0,
    };
  }

  private prune(now: number): void {
    for (const [key, entry] of this.memory) {
      if (entry.windowEndsAt <= now && entry.blockedUntil <= now) this.memory.delete(key);
    }
    // still full: drop the oldest insertions (Map iterates in insertion order)
    const excess = this.memory.size - MEMORY_FALLBACK_MAX_KEYS + 1;
    if (excess > 0) {
      let n = 0;
      for (const key of this.memory.keys()) {
        if (n++ >= excess) break;
        this.memory.delete(key);
      }
    }
  }
}
