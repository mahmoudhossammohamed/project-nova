import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Redis, type RedisOptions } from 'ioredis';
import { AppConfigService } from '../../config';

/**
 * Owns the application's primary Redis connection (cache, throttling, locks, session markers).
 * BullMQ uses its own connections (see `QueuesModule`).
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;
  private readonly extra = new Set<Redis>();

  constructor(private readonly config: AppConfigService) {
    this.client = this.createConnection();
  }

  /** Creates an additional connection to the same Redis (pub/sub, blocking commands…). It is closed on shutdown. */
  createConnection(options: RedisOptions = {}): Redis {
    const connection = new Redis(this.config.redis.url, {
      maxRetriesPerRequest: 2,
      // ioredis 6 defaults to RESP3; keep RESP2 so replies keep their v5 shapes.
      protocol: 2,
      enableReadyCheck: true,
      connectionName: `${this.config.appName}-api`,
      ...options,
    });
    connection.on('error', (err: Error) => this.logger.warn(`Redis error: ${err.message}`));
    if (connection !== this.client) this.extra.add(connection);
    return connection;
  }

  async ping(): Promise<void> {
    const reply = await this.client.ping();
    if (reply !== 'PONG') throw new Error(`Unexpected Redis reply: ${reply}`);
  }

  /** Acquires a short-lived lock (`SET NX PX`); returns a release function or `null` when taken. */
  async tryLock(key: string, ttlMs: number): Promise<(() => Promise<void>) | null> {
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const ok = await this.client.set(`lock:${key}`, token, 'PX', ttlMs, 'NX');
    if (ok !== 'OK') return null;
    return async () => {
      await this.client.eval(
        `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`,
        1,
        `lock:${key}`,
        token,
      );
    };
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.client, ...this.extra].map((c) => c.quit()));
  }
}
