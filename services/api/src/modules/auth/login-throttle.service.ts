import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AppConfigService } from '../../config';
import { ApiException } from '../../common/errors';
import { RedisService, execAll, failClosed, readAttemptCounters } from '../../common/redis';
import { SecurityEventsService } from '../../common/security';

/** Per-account(+IP) failed-login limiter, in addition to the IP based `@ThrottlePreset('auth')`. */
@Injectable()
export class LoginThrottleService {
  /** A whole account (any IP) may fail this many times per window before logins are paused. */
  private static readonly ACCOUNT_FACTOR = 4;
  private readonly logger = new Logger(LoginThrottleService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
    private readonly security: SecurityEventsService,
  ) {}

  static identifierKey(identifier: string): string {
    return createHash('sha256').update(identifier.trim().toLowerCase()).digest('hex').slice(0, 32);
  }

  private keys(identifier: string, ip: string | null) {
    const id = LoginThrottleService.identifierKey(identifier);
    return {
      accountIp: `auth:login-fail:${id}:${ip ?? 'unknown'}`,
      account: `auth:login-fail:${id}`,
    };
  }

  /**
   * Throws `429 RATE_LIMITED` (with `Retry-After`) while the identifier is locked out. Fails *closed*
   * with `503` when Redis cannot count attempts: without the failure counters password guessing would be
   * unlimited, so sign-in pauses during the outage (existing sessions keep working).
   */
  async assertAllowed(identifier: string, ip: string | null): Promise<void> {
    const max = this.config.auth.loginMaxFailedAttempts;
    const keys = this.keys(identifier, ip);
    const [accountIp, account] = await readAttemptCounters(
      this.redis,
      keys.accountIp,
      keys.account,
    );
    const lockedAccountIp = accountIp >= max;
    const lockedAccount = account >= max * LoginThrottleService.ACCOUNT_FACTOR;
    if (!lockedAccountIp && !lockedAccount) return;
    const key = lockedAccountIp ? keys.accountIp : keys.account;
    const [ttl, firstHit] = await failClosed(this.redis, () =>
      Promise.all([
        this.redis.client.ttl(key),
        // one security event per lock-out window, not one per blocked attempt
        this.redis.client.set(
          `auth:lockout-reported:${LoginThrottleService.identifierKey(identifier)}`,
          '1',
          'EX',
          this.config.auth.loginFailureWindowSeconds,
          'NX',
        ),
      ]),
    );
    if (firstHit) {
      await this.security.record('LOGIN_LOCKED_OUT', {
        metadata: { identifierHash: LoginThrottleService.identifierKey(identifier) },
        meta: { ip, userAgent: null },
      });
    }
    throw ApiException.tooManyRequests(
      ttl > 0 ? ttl : this.config.auth.loginFailureWindowSeconds,
      'Too many failed sign-in attempts, please try again later',
    );
  }

  /** A failure that cannot be counted answers `503`, never "wrong password". */
  async recordFailure(identifier: string, ip: string | null): Promise<void> {
    const keys = this.keys(identifier, ip);
    const window = this.config.auth.loginFailureWindowSeconds;
    await failClosed(this.redis, () => {
      const pipeline = this.redis.client.pipeline();
      for (const key of [keys.accountIp, keys.account]) {
        pipeline.incr(key);
        pipeline.expire(key, window, 'NX');
      }
      return execAll(pipeline);
    });
  }

  /** Best effort after a successful sign-in: a counter left behind only makes the limit stricter. */
  async reset(identifier: string, ip: string | null): Promise<void> {
    try {
      await this.redis.client.del(this.keys(identifier, ip).accountIp);
    } catch (err) {
      this.logger.warn(`failed-login counter not cleared: ${(err as Error).message}`);
    }
  }
}
