import { HttpStatus } from '@nestjs/common';
import type { AppConfigService } from '../../config';
import type { RedisService } from '../../common/redis';
import type { SecurityEventsService } from '../../common/security';
import { ApiException } from '../../common/errors';
import { LoginThrottleService } from './login-throttle.service';

/** Redis with just what the limiter uses; `failing` makes one pipelined command error. */
function fakeRedis({ available = true, counter = '0', failing = '' } = {}) {
  const pipeline = () => {
    const commands: string[] = [];
    const queue = (name: string) => () => {
      commands.push(name);
      return chain;
    };
    const chain = {
      set: queue('set'),
      get: queue('get'),
      incr: queue('incr'),
      expire: queue('expire'),
      exec: () =>
        Promise.resolve(
          commands.map((name) =>
            name === failing
              ? [new Error('OOM command not allowed'), null]
              : [null, name === 'get' ? counter : 'OK'],
          ),
        ),
    };
    return chain;
  };
  return {
    available,
    client: {
      pipeline: jest.fn(pipeline),
      ttl: jest.fn().mockResolvedValue(60),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    },
  };
}

function build(redis: ReturnType<typeof fakeRedis>) {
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

describe('LoginThrottleService', () => {
  it('allows sign-in below the failure threshold', async () => {
    const service = build(fakeRedis({ counter: '2' }));
    await expect(service.assertAllowed('a@b.c', '1.1.1.1')).resolves.toBeUndefined();
  });

  it('rate limits a locked account', async () => {
    const service = build(fakeRedis({ counter: '5' }));
    expect(await statusOf(service.assertAllowed('a@b.c', '1.1.1.1'))).toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
  });

  it('fails closed with 503 when Redis is known to be down, without calling it', async () => {
    const redis = fakeRedis({ available: false });
    expect(await statusOf(build(redis).assertAllowed('a@b.c', null))).toBe(
      HttpStatus.SERVICE_UNAVAILABLE,
    );
    expect(redis.client.pipeline).not.toHaveBeenCalled();
  });

  it.each(['get', 'set'])('fails closed with 503 when the %s command fails', async (failing) => {
    const service = build(fakeRedis({ failing }));
    expect(await statusOf(service.assertAllowed('a@b.c', null))).toBe(
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  });

  it('answers 503, not "wrong password", when a failure cannot be counted', async () => {
    const service = build(fakeRedis({ failing: 'incr' }));
    expect(await statusOf(service.recordFailure('a@b.c', null))).toBe(
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  });

  it('keeps a successful sign-in when the counter cannot be cleared', async () => {
    await expect(build(fakeRedis()).reset('a@b.c', null)).resolves.toBeUndefined();
  });
});
