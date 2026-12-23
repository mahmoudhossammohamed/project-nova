import { Injectable } from '@nestjs/common';
import { ApiException } from '../../common/errors';
import { UserPresenter, userSummarySelect } from '../../common/presenters';
import { VisibilityService } from '../../common/privacy';
import { PrismaService } from '../../database';
import type {
  SearchHistoryItemDto,
  SearchSuggestionsDto,
  SearchTrendingDto,
} from './dto/search.dto';
import { escapeLike, SearchService } from './search.service';
import { EventsService } from '../events/events.service';

export const HISTORY_MAX_PER_USER = 50;
/** Trending/suggestion window and retention of raw `SearchEvent`s. */
export const TRENDING_WINDOW_DAYS = 7;
export const SEARCH_EVENT_RETENTION_DAYS = 30;
/** A query only surfaces to other people once this many distinct users searched for it (privacy). */
export const MIN_DISTINCT_USERS = 2;
const MIN_RECORD_LENGTH = 2;
const SUGGESTION_LIMIT = 5;

@Injectable()
export class SearchHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly users: UserPresenter,
    private readonly search: SearchService,
    private readonly events: EventsService,
  ) {}

  /** Upserts the history row (bumping it to the top), adds a trending event and trims old history. */
  async record(userId: string, query: string): Promise<void> {
    if (query.length < MIN_RECORD_LENGTH) return;
    // Analytics only gets the length: the query text stays in the privacy-scoped search tables.
    this.events.emitServer({
      type: 'search_performed',
      userId,
      properties: { queryLength: query.length },
    });
    await this.prisma.$transaction([
      this.prisma.searchHistory.upsert({
        where: { userId_query: { userId, query } },
        create: { userId, query },
        update: { updatedAt: new Date() },
      }),
      this.prisma.searchEvent.create({ data: { userId, query } }),
    ]);
    const stale = await this.prisma.searchHistory.findMany({
      where: { userId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      skip: HISTORY_MAX_PER_USER,
      select: { id: true },
    });
    if (stale.length > 0) {
      await this.prisma.searchHistory.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });
    }
  }

  async history(userId: string): Promise<SearchHistoryItemDto[]> {
    const rows = await this.prisma.searchHistory.findMany({
      where: { userId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: HISTORY_MAX_PER_USER,
    });
    return rows.map((r) => ({ id: r.id, query: r.query, updatedAt: r.updatedAt.toISOString() }));
  }

  async clear(userId: string): Promise<void> {
    await this.prisma.searchHistory.deleteMany({ where: { userId } });
  }

  async remove(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.searchHistory.deleteMany({ where: { id, userId } });
    if (count === 0) throw ApiException.notFound('Search history entry not found');
  }

  async suggestions(viewerId: string | null, q: string): Promise<SearchSuggestionsDto> {
    const since = new Date(Date.now() - TRENDING_WINDOW_DAYS * 86_400_000);
    const own = viewerId
      ? await this.prisma.searchHistory.findMany({
          where: { userId: viewerId, query: { startsWith: escapeLike(q), mode: 'insensitive' } },
          orderBy: { updatedAt: 'desc' },
          take: SUGGESTION_LIMIT,
          select: { query: true },
        })
      : [];
    const popular = await this.popularQueries(q, since, SUGGESTION_LIMIT);
    const queries = [...new Set([...own.map((r) => r.query), ...popular.map((r) => r.query)])]
      .filter((query) => query !== q)
      .slice(0, SUGGESTION_LIMIT);

    const [userRows, tagRows] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          AND: [
            this.visibility.userVisibleWhere(viewerId),
            {
              OR: [
                { username: { startsWith: escapeLike(q), mode: 'insensitive' } },
                { profile: { displayName: { startsWith: escapeLike(q), mode: 'insensitive' } } },
              ],
            },
          ],
        },
        orderBy: [{ isVerified: 'desc' }, { profile: { followersCount: 'desc' } }, { id: 'asc' }],
        take: SUGGESTION_LIMIT,
        select: userSummarySelect,
      }),
      this.prisma.hashtag.findMany({
        where: { isBlocked: false, videosCount: { gt: 0 }, tag: { startsWith: escapeLike(q) } },
        orderBy: [{ videosCount: 'desc' }, { id: 'asc' }],
        take: SUGGESTION_LIMIT,
      }),
    ]);
    return {
      queries,
      users: await this.users.toSummary(userRows, viewerId),
      hashtags: tagRows.map((t) => ({ tag: t.tag, videosCount: t.videosCount })),
    };
  }

  async trending(limit: number): Promise<SearchTrendingDto> {
    const since = new Date(Date.now() - TRENDING_WINDOW_DAYS * 86_400_000);
    const [queries, hashtags] = await Promise.all([
      this.popularQueries(null, since, limit),
      this.search.trendingHashtags(limit),
    ]);
    return { queries, hashtags };
  }

  private async popularQueries(
    prefix: string | null,
    since: Date,
    limit: number,
  ): Promise<Array<{ query: string; count: number }>> {
    const like = prefix === null ? '%' : `${escapeLike(prefix)}%`;
    const rows = await this.prisma.$queryRaw<Array<{ query: string; count: bigint }>>`
      SELECT query, count(*) AS count
      FROM search_events
      WHERE "createdAt" >= ${since} AND query LIKE ${like}
      GROUP BY query
      HAVING count(DISTINCT "userId") >= ${MIN_DISTINCT_USERS}
      ORDER BY count(*) DESC, query ASC
      LIMIT ${limit}`;
    return rows.map((r) => ({ query: r.query, count: Number(r.count) }));
  }
}
