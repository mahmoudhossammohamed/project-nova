import { Injectable } from '@nestjs/common';
import { decodeCursor, encodeCursor } from '../../common/pagination';
import type { Locale } from '../../common/http/locale';
import { MediaUrlService } from '../../common/media';
import { FeaturePortsService } from '../../common/ports';
import { UserPresenter, userSummarySelect } from '../../common/presenters';
import { VisibilityService } from '../../common/privacy';
import { Prisma, PrismaService } from '../../database';
import { HashtagsService } from '../categories/hashtags.service';
import { ProjectPresenter, projectSelect } from '../projects/project.presenter';
import type { VideoViewDto } from '../videos/dto/video-views.dto';
import { toCategoryView } from '../videos/video.presenter';
import type {
  SearchAllResultDto,
  SearchQueryDto,
  SearchSort,
  SearchTypedResultDto,
} from './dto/search.dto';

/** Candidates fetched per match class (prefix / substring) before ranking in memory. */
export const CANDIDATE_CAP = 150;
/** Items per section for `type=all` when no `limit` is given. */
const ALL_SECTION_DEFAULT = 5;

export type MatchKind = 'exact' | 'prefix' | 'word' | 'substring' | 'none';

/** Lowercase, trimmed, whitespace collapsed; leading `#`/`@` removed. */
export function normalizeQuery(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[#@]+/, '')
    .toLowerCase();
}

/** Prisma passes `contains`/`startsWith` values to LIKE unescaped, so wildcards must be neutralised. */
export const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Match strength of `q` inside one text: exact > prefix > word-prefix > substring. */
export function matchKind(text: string | null | undefined, q: string): MatchKind {
  if (!text) return 'none';
  const t = text.toLowerCase();
  if (t === q) return 'exact';
  if (t.startsWith(q)) return 'prefix';
  if (t.includes(` ${q}`)) return 'word';
  return t.includes(q) ? 'substring' : 'none';
}

const MATCH_SCORE: Record<MatchKind, number> = {
  exact: 100,
  prefix: 70,
  word: 45,
  substring: 30,
  none: 0,
};

export function textScore(texts: Array<string | null | undefined>, q: string): number {
  return Math.max(0, ...texts.map((text) => MATCH_SCORE[matchKind(text, q)]));
}

/** `ln(1 + popularity)` scaled so popularity can reorder items of the same match class, never across classes. */
export function popularityScore(popularity: number): number {
  return Math.min(Math.log1p(Math.max(popularity, 0)) * 2, 20);
}

interface Ranked<Row> {
  row: Row;
  score: number;
  popularity: number;
  createdAt: Date;
  id: string;
}

interface OffsetCursor {
  o: number;
}

const decodeOffset = (cursor: string | undefined): number =>
  cursor
    ? decodeCursor<number>(cursor, (v) =>
        typeof v === 'object' &&
        v !== null &&
        Number.isInteger((v as OffsetCursor).o) &&
        (v as OffsetCursor).o >= 0
          ? (v as OffsetCursor).o
          : null,
      )
    : 0;

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly users: UserPresenter,
    private readonly projects: ProjectPresenter,
    private readonly ports: FeaturePortsService,
    private readonly media: MediaUrlService,
    private readonly hashtagsService: HashtagsService,
  ) {}

  async search(
    viewerId: string | null,
    query: SearchQueryDto,
    q: string,
    locale: Locale,
  ): Promise<SearchAllResultDto | SearchTypedResultDto> {
    if (query.type === 'all') {
      const limit = query.cursor || !query.limit ? ALL_SECTION_DEFAULT : query.limit;
      const section = { ...query, limit, cursor: undefined };
      const [users, videos, hashtags, categories, projects] = await Promise.all([
        this.users_(viewerId, section, q),
        this.videos(viewerId, section, q),
        this.hashtags(section, q),
        this.categories(section, q, locale),
        this.projectsSearch(viewerId, section, q),
      ]);
      return {
        users: users.items,
        videos: videos.items,
        hashtags: hashtags.items,
        categories: categories.items,
        projects: projects.items,
      };
    }
    switch (query.type) {
      case 'users':
        return this.users_(viewerId, query, q);
      case 'videos':
        return this.videos(viewerId, query, q);
      case 'hashtags':
        return this.hashtags(query, q);
      case 'categories':
        return this.categories(query, q, locale);
      default:
        return this.projectsSearch(viewerId, query, q);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // ranking + offset pagination over a bounded candidate window
  // ---------------------------------------------------------------------------------------------

  private paginate<Row>(
    candidates: Ranked<Row>[],
    query: Pick<SearchQueryDto, 'cursor' | 'limit' | 'sort'>,
  ): { rows: Row[]; nextCursor: string | null } {
    const relevance = (a: Ranked<Row>, b: Ranked<Row>) => b.score - a.score;
    const compare = new Map<SearchSort, (a: Ranked<Row>, b: Ranked<Row>) => number>([
      ['relevance', relevance],
      ['popular', (a, b) => b.popularity - a.popularity || b.score - a.score],
      ['recent', (a, b) => b.createdAt.getTime() - a.createdAt.getTime()],
    ]);
    const byKey = compare.get(query.sort ?? 'relevance') ?? relevance;
    const sorted = [...candidates].sort(
      (a, b) => byKey(a, b) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    );
    const offset = decodeOffset(query.cursor);
    const limit = query.limit;
    const slice = sorted.slice(offset, offset + limit);
    const next = offset + limit < sorted.length ? encodeCursor({ o: offset + limit }) : null;
    return { rows: slice.map((c) => c.row), nextCursor: next };
  }

  /** Two bounded fetches (prefix matches first, then substring matches) merged by id. */
  private async candidates<Row extends { id: string }>(
    fetch: (match: 'prefix' | 'contains') => Promise<Row[]>,
  ): Promise<Row[]> {
    const [prefix, contains] = await Promise.all([fetch('prefix'), fetch('contains')]);
    const map = new Map<string, Row>();
    for (const row of [...prefix, ...contains]) map.set(row.id, row);
    return [...map.values()];
  }

  private textFilter(
    field: string,
    q: string,
    match: 'prefix' | 'contains',
  ): Record<string, unknown> {
    return {
      [field]: {
        [match === 'prefix' ? 'startsWith' : 'contains']: escapeLike(q),
        mode: 'insensitive',
      },
    };
  }

  // ---------------------------------------------------------------------------------------------
  // users
  // ---------------------------------------------------------------------------------------------

  async users_(viewerId: string | null, query: SearchQueryDto, q: string) {
    const skillFilter: Prisma.UserWhereInput[] = query.skill
      ? [{ profile: { skills: { hasSome: skillVariants(query.skill) } } }]
      : [];
    const verified: Prisma.UserWhereInput[] = query.verifiedOnly ? [{ isVerified: true }] : [];
    const rows = await this.candidates((match) =>
      this.prisma.user.findMany({
        where: {
          AND: [
            this.visibility.userVisibleWhere(viewerId),
            {
              OR: [
                this.textFilter('username', q, match),
                { profile: this.textFilter('displayName', q, match) },
              ],
            },
            ...skillFilter,
            ...verified,
          ] as Prisma.UserWhereInput[],
        },
        orderBy: [{ isVerified: 'desc' }, { profile: { followersCount: 'desc' } }, { id: 'asc' }],
        take: CANDIDATE_CAP,
        select: {
          ...userSummarySelect,
          createdAt: true,
          profile: { select: { displayName: true, avatarKey: true, followersCount: true } },
        },
      }),
    );
    const ranked: Ranked<(typeof rows)[number]>[] = rows.map((row) => ({
      row,
      id: row.id,
      createdAt: row.createdAt,
      popularity: row.profile?.followersCount ?? 0,
      score:
        textScore([row.username, row.profile?.displayName], q) +
        popularityScore(row.profile?.followersCount ?? 0) +
        (row.isVerified ? 15 : 0),
    }));
    const page = this.paginate(ranked, query);
    return {
      items: await this.users.toSummary(page.rows, viewerId),
      nextCursor: page.nextCursor,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // videos
  // ---------------------------------------------------------------------------------------------

  async videos(viewerId: string | null, query: SearchQueryDto, q: string) {
    const extra: Prisma.VideoWhereInput[] = [];
    if (query.categoryId) extra.push({ categoryId: query.categoryId });
    if (query.verifiedOnly) extra.push({ author: { isVerified: true } });
    const rows = await this.candidates((match) =>
      this.prisma.video.findMany({
        where: {
          AND: [
            this.visibility.videoVisibleWhere(viewerId),
            {
              OR: [
                this.textFilter('caption', q, match),
                ...(match === 'contains' ? [this.textFilter('description', q, match)] : []),
                { hashtags: { some: { hashtag: this.textFilter('tag', q, match) } } },
              ],
            },
            ...extra,
          ] as Prisma.VideoWhereInput[],
        },
        orderBy: [{ trendingScore: 'desc' }, { likesCount: 'desc' }, { id: 'asc' }],
        take: CANDIDATE_CAP,
        select: {
          id: true,
          caption: true,
          description: true,
          createdAt: true,
          publishedAt: true,
          viewsCount: true,
          likesCount: true,
          hashtags: { select: { hashtag: { select: { tag: true } } } },
          author: { select: { isVerified: true } },
        },
      }),
    );
    const ranked: Ranked<(typeof rows)[number]>[] = rows.map((row) => {
      const popularity = row.likesCount * 3 + row.viewsCount;
      return {
        row,
        id: row.id,
        createdAt: row.publishedAt ?? row.createdAt,
        popularity,
        score:
          Math.max(
            textScore([row.caption], q),
            textScore(
              row.hashtags.map((h) => h.hashtag.tag),
              q,
            ) - 5,
            textScore([row.description], q) - 10,
          ) +
          popularityScore(popularity) +
          (row.author.isVerified ? 5 : 0),
      };
    });
    const page = this.paginate(ranked, query);
    const items = (await this.ports.videoViews(
      page.rows.map((r) => r.id),
      viewerId,
    )) as VideoViewDto[];
    return { items, nextCursor: page.nextCursor };
  }

  // ---------------------------------------------------------------------------------------------
  // hashtags & categories (public reference data)
  // ---------------------------------------------------------------------------------------------

  async hashtags(query: SearchQueryDto, q: string) {
    const rows = await this.candidates((match) =>
      this.prisma.hashtag.findMany({
        where: { isBlocked: false, videosCount: { gt: 0 }, ...this.textFilter('tag', q, match) },
        orderBy: [{ videosCount: 'desc' }, { id: 'asc' }],
        take: CANDIDATE_CAP,
      }),
    );
    const ranked: Ranked<(typeof rows)[number]>[] = rows.map((row) => ({
      row,
      id: row.id,
      createdAt: row.createdAt,
      popularity: row.videosCount,
      score: textScore([row.tag], q) + popularityScore(row.videosCount),
    }));
    const page = this.paginate(ranked, query);
    return {
      items: page.rows.map((r) => ({ tag: r.tag, videosCount: r.videosCount })),
      nextCursor: page.nextCursor,
    };
  }

  async categories(query: SearchQueryDto, q: string, locale: Locale) {
    const all = await this.prisma.category.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const ranked: Ranked<(typeof all)[number]>[] = [];
    for (const row of all) {
      const view = toCategoryView(row, null, locale);
      const score = textScore([view.name, row.name, row.slug], q);
      if (score === 0) continue;
      ranked.push({ row, id: row.id, createdAt: row.createdAt, popularity: 0, score });
    }
    const page = this.paginate(ranked, query);
    const icons = await this.media.urls(page.rows.map((r) => r.iconKey));
    return {
      items: page.rows.map((row) =>
        toCategoryView(row, row.iconKey ? (icons.get(row.iconKey) ?? null) : null, locale),
      ),
      nextCursor: page.nextCursor,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // projects
  // ---------------------------------------------------------------------------------------------

  async projectsSearch(viewerId: string | null, query: SearchQueryDto, q: string) {
    const extra: Prisma.ProjectWhereInput[] = [];
    if (query.skill) extra.push({ skills: { hasSome: skillVariants(query.skill) } });
    if (query.verifiedOnly) extra.push({ owner: { isVerified: true } });
    const rows = await this.candidates((match) =>
      this.prisma.project.findMany({
        where: {
          AND: [
            this.visibility.projectVisibleWhere(viewerId),
            {
              OR: [
                this.textFilter('name', q, match),
                ...(match === 'contains' ? [this.textFilter('description', q, match)] : []),
              ],
            },
            ...extra,
          ] as Prisma.ProjectWhereInput[],
        },
        orderBy: [{ likesCount: 'desc' }, { id: 'asc' }],
        take: CANDIDATE_CAP,
        select: {
          id: true,
          name: true,
          description: true,
          skills: true,
          likesCount: true,
          createdAt: true,
          owner: { select: { isVerified: true } },
        },
      }),
    );
    const ranked: Ranked<(typeof rows)[number]>[] = rows.map((row) => ({
      row,
      id: row.id,
      createdAt: row.createdAt,
      popularity: row.likesCount,
      score:
        Math.max(textScore([row.name], q), textScore([row.description], q) - 10) +
        popularityScore(row.likesCount) +
        (row.owner.isVerified ? 5 : 0),
    }));
    const page = this.paginate(ranked, query);
    if (page.rows.length === 0) return { items: [], nextCursor: page.nextCursor };
    const full = await this.prisma.project.findMany({
      where: { id: { in: page.rows.map((r) => r.id) } },
      select: projectSelect(viewerId),
    });
    const byId = new Map(full.map((p) => [p.id, p]));
    const ordered = page.rows.flatMap((r) => byId.get(r.id) ?? []);
    return { items: await this.projects.toViews(ordered, viewerId), nextCursor: page.nextCursor };
  }

  trendingHashtags(limit: number) {
    return this.hashtagsService.trending(limit);
  }
}

/** Skills are free text; match the usual spellings of what the caller typed. */
function skillVariants(skill: string): string[] {
  const trimmed = skill.trim();
  const lower = trimmed.toLowerCase();
  return [
    ...new Set([
      trimmed,
      lower,
      lower.charAt(0).toUpperCase() + lower.slice(1),
      lower.toUpperCase(),
    ]),
  ];
}
