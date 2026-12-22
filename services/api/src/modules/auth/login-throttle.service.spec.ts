import { HttpStatus } from '@nestjs/common';
import type { AppConfigService } from '../../config';
import type { RedisService } from '../../common/redis';
import type { SecurityEventsService } from '../../common/security';
import { ApiException } from '../../common/errors';
import { LoginThrottleService } from './login-throttle.service';

function build(redis: {
  available: boolean;
  client: { get: jest.Mock; ttl: jest.Mock; set?: jest.Mock };
}) {
  const config = {
    auth: { loginMaxFailedAttempts: 5, loginFailureWindowSeconds: 900 },
  } as unknown as AppConfigService;
  const security = { record: jest.fn() } as unknown as SecurityEventsService;
  return new LoginThrottleService(redis as unknown as RedisService, config, security);
}

async function statusOf(promise: Promise<unknown>): Promise<number | undefined> {
  try {
    await promise;
    return undefined;
  } catch (err) {
    return (err as ApiException).getStatus();
  }
}

describe('LoginThrottleService.assertAllowed', () => {
  it('allows sign-in below the failure threshold', async () => {
    const service = build({
      available: true,
      client: { get: jest.fn().mockResolvedValue('2'), ttl: jest.fn() },
    });
    await expect(service.assertAllowed('a@b.c', '1.1.1.1')).resolves.toBeUndefined();
  });

  it('rate limits a locked account', async () => {
    const service = build({
      available: true,
      client: {
        get: jest.fn().mockResolvedValue('5'),
        ttl: jest.fn().mockResolvedValue(60),
        set: jest.fn().mockResolvedValue('OK'),
      },
    });
    expect(await statusOf(service.assertAllowed('a@b.c', '1.1.1.1'))).toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
  });

  it('fails closed with 503 when Redis is known to be down, without calling it', async () => {
    const get = jest.fn();
    const service = build({ available: false, client: { get, ttl: jest.fn() } });
    expect(await statusOf(service.assertAllowed('a@b.c', null))).toBe(
      HttpStatus.SERVICE_UNAVAILABLE,
    );
    expect(get).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when the Redis read errors', async () => {
    const service = build({
      available: true,
      client: { get: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')), ttl: jest.fn() },
    });
    expect(await statusOf(service.assertAllowed('a@b.c', null))).toBe(
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  });
});
