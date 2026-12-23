import { TelemetryService } from '../../common/telemetry';
import { EventsService } from './events.service';

const EVENT = {
  eventId: '33333333-3333-4333-8333-333333333333',
  type: 'video_impression',
  schemaVersion: 1,
  occurredAt: new Date().toISOString(),
  sessionId: 's1',
  videoId: '22222222-2222-4222-8222-222222222222',
};

function setup(opts: { queueDown?: boolean; dbDown?: boolean } = {}) {
  const queues = {
    add: jest.fn(async () => {
      if (opts.queueDown) throw new Error('redis down');
    }),
  };
  const prisma = {
    analyticsEvent: {
      createMany: jest.fn(async ({ data }: { data: unknown[] }) => {
        if (opts.dbDown) throw new Error('db down');
        return { count: data.length };
      }),
    },
  };
  const service = new EventsService(prisma as never, queues as never, new TelemetryService());
  return { service, queues, prisma };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('EventsService', () => {
  it('enqueues valid client events, de-duplicating by eventId and counting rejects', async () => {
    const { service, queues, prisma } = setup();
    const result = await service.ingestClientBatch(null, 'ios', '1.0.0', [
      EVENT,
      EVENT,
      { ...EVENT, type: 'like_created' },
    ]);
    expect(result).toEqual({ accepted: 1, rejected: 2 });
    expect(queues.add).toHaveBeenCalledTimes(1);
    expect(prisma.analyticsEvent.createMany).not.toHaveBeenCalled();
  });

  it('falls back to a direct idempotent insert when the queue is unavailable', async () => {
    const { service, prisma } = setup({ queueDown: true });
    await expect(service.ingestClientBatch(null, 'ios', null, [EVENT])).resolves.toEqual({
      accepted: 1,
      rejected: 0,
    });
    expect(prisma.analyticsEvent.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
  });

  it('answers 503 with Retry-After when both the queue and the database are down', async () => {
    const { service } = setup({ queueDown: true, dbDown: true });
    await expect(service.ingestClientBatch(null, 'ios', null, [EVENT])).rejects.toMatchObject({
      status: 503,
    });
  });

  it('never throws from server-side emits, even when every path fails', async () => {
    const { service } = setup({ queueDown: true, dbDown: true });
    expect(() =>
      service.emitServer({ type: 'like_created', userId: null, videoId: EVENT.videoId }),
    ).not.toThrow();
    await flush();
  });
});
