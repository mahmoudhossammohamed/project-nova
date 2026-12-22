import { TelemetryService } from '../../common/telemetry';
import { DEFAULT_FEED_WEIGHTS, type FeedWeights } from './feed.config';
import { FeedService } from './feed.service';
import type { RankedVideo, RankingRequest, RankingStrategy } from './ranking-strategy';

/**
 * Degradation behaviour of "For You": ranking failures, slow ranking and Redis outages must never turn
 * into a failed feed request (docs/architecture/RELIABILITY.md).
 */
describe('FeedService resilience', () => {
  const weights: FeedWeights = { ...DEFAULT_FEED_WEIGHTS, rankingTimeoutMs: 50 };
  let redisStore: Map<string, { value: string; ttl: number }>;
  let redisDown: boolean;
  let strategy: jest.Mocked<RankingStrategy>;
  let telemetry: TelemetryService;
  let fallbackQuery: jest.Mock;

  const build = () => {
    const redis = {
      available: true,
      client: {
        get: jest.fn(async (key: string) => {
          if (redisDown) throw new Error('ECONNREFUSED');
          return redisStore.get(key)?.value ?? null;
        }),
        set: jest.fn(async (key: string, value: string, _ex: string, ttl: number) => {
          if (redisDown) throw new Error('ECONNREFUSED');
          redisStore.set(key, { value, ttl });
          return 'OK';
        }),
      },
    };
    const prisma = {
      video: {
        findMany: jest.fn(async (args: { orderBy?: unknown; where: unknown }) => {
          // fallback query is ordered; the visibility re-check is not
          if (args.orderBy) return fallbackQuery(args);
          const ids = JSON.stringify(args.where).match(/"in":\[(.*?)\]/)?.[1] ?? '';
          return ids
            .split(',')
            .filter(Boolean)
            .map((id) => ({ id: JSON.parse(id) as string }));
        }),
      },
    };
    const visibility = { videoVisibleWhere: () => ({}) };
    const presenter = {
      viewsByIds: jest.fn(async (ids: string[]) => ids.map((id) => ({ id }))),
    };
    return new FeedService(
      prisma as never,
      visibility as never,
      redis as never,
      {} as never,
      presenter as never,
      strategy,
      weights,
      telemetry,
    );
  };

  const fallbackCount = async (reason: string) => {
    const metric = await telemetry.registry
      .getSingleMetric('nova_feed_ranking_fallback_total')
      ?.get();
    return metric?.values.find((v) => v.labels.reason === reason)?.value ?? 0;
  };

  beforeEach(() => {
    redisStore = new Map();
    redisDown = false;
    telemetry = new TelemetryService();
    fallbackQuery = jest.fn(async () => [{ id: 'trend-1' }, { id: 'trend-2' }]);
    strategy = {
      name: 'test',
      rank: jest.fn(async (_request: RankingRequest): Promise<RankedVideo[]> => [
        { id: 'p1', score: 1 },
        { id: 'p2', score: 0.5 },
      ]),
    };
  });

  it('serves the personalised ranking and caches it with the normal TTL', async () => {
    const page = await build().forYou('viewer', { limit: 10 });
    expect(page.items.map((v) => v.id)).toEqual(['p1', 'p2']);
    expect([...redisStore.values()][0].ttl).toBe(weights.snapshotTtlSeconds);
  });

  it('falls back to trending when ranking throws, with a short snapshot TTL', async () => {
    strategy.rank.mockRejectedValue(new Error('db timeout'));
    const page = await build().forYou('viewer', { limit: 10 });
    expect(page.items.map((v) => v.id)).toEqual(['trend-1', 'trend-2']);
    expect([...redisStore.values()][0].ttl).toBe(weights.fallbackSnapshotTtlSeconds);
    expect(await fallbackCount('error')).toBe(1);
  });

  it('falls back when ranking exceeds its time budget', async () => {
    strategy.rank.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve([{ id: 'late', score: 1 }]), 500)),
    );
    const page = await build().forYou('viewer', { limit: 10 });
    expect(page.items.map((v) => v.id)).toEqual(['trend-1', 'trend-2']);
    expect(await fallbackCount('timeout')).toBe(1);
  });

  it('opens the circuit after repeated failures and stops calling the strategy', async () => {
    strategy.rank.mockRejectedValue(new Error('down'));
    const service = build();
    for (let i = 0; i < 5; i++) await service.forYou(`viewer-${i}`, { limit: 5 });
    expect(service.breaker.state).toBe('open');
    strategy.rank.mockClear();
    const page = await service.forYou('viewer-x', { limit: 5 });
    expect(strategy.rank).not.toHaveBeenCalled();
    expect(page.items).toHaveLength(2);
    expect(await fallbackCount('circuit_open')).toBe(1);
  });

  it('keeps serving the feed when Redis is unavailable', async () => {
    redisDown = true;
    const page = await build().forYou('viewer', { limit: 1 });
    expect(page.items.map((v) => v.id)).toEqual(['p1']);
    expect(page.nextCursor).not.toBeNull();
  });
});
