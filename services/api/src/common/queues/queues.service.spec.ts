import type { ModuleRef } from '@nestjs/core';
import { DEFAULT_JOB_OPTIONS, QUEUES } from '@nova/shared-contracts';
import type { RedisService } from '../redis/redis.service';
import { TimeoutError } from '../resilience';
import { ENQUEUE_TIMEOUT_MS, QueuesService, QueueUnavailableError } from './queues.service';

function build(add: jest.Mock, available = true) {
  const moduleRef = { get: () => ({ add }) } as unknown as ModuleRef;
  return new QueuesService(moduleRef, { available } as RedisService);
}

describe('QueuesService.add', () => {
  afterEach(() => jest.useRealTimers());

  it('enqueues with the default job options merged with the caller options', async () => {
    const add = jest.fn().mockResolvedValue({ id: 'j1' });
    await expect(build(add).add(QUEUES.MAIL, 'send', { to: 'x' }, { jobId: 'a' })).resolves.toEqual(
      { id: 'j1' },
    );
    expect(add).toHaveBeenCalledWith('send', { to: 'x' }, { ...DEFAULT_JOB_OPTIONS, jobId: 'a' });
  });

  it('rejects immediately without touching BullMQ while Redis is known to be down', async () => {
    const add = jest.fn();
    await expect(build(add, false).add(QUEUES.MAIL, 'send', {})).rejects.toBeInstanceOf(
      QueueUnavailableError,
    );
    expect(add).not.toHaveBeenCalled();
  });

  it('times out instead of hanging when BullMQ never answers', async () => {
    jest.useFakeTimers();
    const pending = build(jest.fn(() => new Promise(() => undefined))).add(QUEUES.MAIL, 'send', {});
    const assertion = expect(pending).rejects.toBeInstanceOf(TimeoutError);
    jest.advanceTimersByTime(ENQUEUE_TIMEOUT_MS);
    await assertion;
  });
});
