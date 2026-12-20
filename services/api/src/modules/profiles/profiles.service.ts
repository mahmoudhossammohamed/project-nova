import { Injectable } from '@nestjs/common';
import type { Page } from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { keysetQuery, toCursorPage } from '../../common/pagination';
import { FeaturePortsService, type VideoViewModel } from '../../common/ports';
import { UserPresenter, userProfileSelect, type ProfileViewDto } from '../../common/presenters';
import { VisibilityService } from '../../common/privacy';
import { Prisma, PrismaService } from '../../database';
import { UserAccessService } from '../social';
import { ProjectPresenter, projectSelect, type ProjectViewDto } from '../projects';
import {
  MAX_FEATURED_PROJECTS,
  MAX_PORTFOLIO_LINKS,
  type CreatePortfolioLinkDto,
  type PortfolioLinkDto,
  type PortfolioViewDto,
  type UpdatePortfolioLinkDto,
} from './dto/profile.dto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PageQuery {
  cursor?: string;
  limit?: number;
}

type VideoOrder = Prisma.VideoOrderByWithRelationInput;
type JoinOrder = Prisma.VideoLikeOrderByWithRelationInput;

@Injectable()
export class ProfilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly users: UserPresenter,
    private readonly access: UserAccessService,
    private readonly projects: ProjectPresenter,
    private readonly ports: FeaturePortsService,
  ) {}

  // ────────────────────────────── public profile ──────────────────────────────

  async getProfile(idOrUsername: string, viewerId: string | null): Promise<ProfileViewDto> {
    const where: Prisma.UserWhereInput = UUID_RE.test(idOrUsername)
      ? { id: idOrUsername }
      : { username: idOrUsername.replace(/^@/, '').toLowerCase() };
    const user = await this.prisma.user.findFirst({ where, select: userProfileSelect });
    if (!user) throw ApiException.notFound('User not found');
    await this.access.resolve(viewerId, user.id);
    return this.users.toProfileView(user, viewerId);
  }

  async listVideos(
    userId: string,
    viewerId: string | null,
    query: PageQuery,
  ): Promise<Page<VideoViewModel>> {
    await this.access.requireContent(viewerId, userId);
    const q = keysetQuery<Prisma.VideoWhereInput, VideoOrder>({
      cursor: query.cursor,
      limit: query.limit,
      timeField: 'publishedAt',
    });
    const scope: Prisma.VideoWhereInput =
      viewerId === userId
        ? { AND: [this.visibility.videoOwnerWhere(userId), { publishedAt: { not: null } }] }
        : { AND: [this.visibility.videoVisibleWhere(viewerId), { authorId: userId }] };
    const rows = await this.prisma.video.findMany({
      where: { AND: [scope, q.where] },
      orderBy: q.orderBy,
      take: q.take,
      select: { id: true, publishedAt: true },
    });
    return this.renderVideos(rows, q, viewerId, (r) => ({ time: r.publishedAt!, id: r.id }));
  }

  async listProjects(
    userId: string,
    viewerId: string | null,
    query: PageQuery,
  ): Promise<Page<ProjectViewDto>> {
    await this.access.requireContent(viewerId, userId);
    const q = keysetQuery<Prisma.ProjectWhereInput, Prisma.ProjectOrderByWithRelationInput>({
      cursor: query.cursor,
      limit: query.limit,
    });
    const rows = await this.prisma.project.findMany({
      where: { AND: [this.visibility.projectVisibleWhere(viewerId), { ownerId: userId }, q.where] },
      orderBy: q.orderBy,
      take: q.take,
      select: projectSelect(viewerId),
    });
    const page = toCursorPage(rows, q, (r) => ({ time: r.createdAt, id: r.id }));
    return {
      items: await this.projects.toViews(page.items, viewerId),
      nextCursor: page.nextCursor,
    };
  }

  async getPortfolio(userId: string, viewerId: string | null): Promise<PortfolioViewDto> {
    await this.access.requireContent(viewerId, userId);
    const [links, rows] = await Promise.all([
      this.prisma.portfolioLink.findMany({
        where: { userId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        take: MAX_PORTFOLIO_LINKS,
      }),
      this.prisma.project.findMany({
        where: {
          AND: [
            this.visibility.projectVisibleWhere(viewerId),
            { ownerId: userId, isFeatured: true },
          ],
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: MAX_FEATURED_PROJECTS,
        select: projectSelect(viewerId),
      }),
    ]);
    return {
      links: links.map(toLinkDto),
      featuredProjects: await this.projects.toViews(rows, viewerId),
    };
  }

  // ────────────────────────────── own video collections ──────────────────────────────

  async listSaved(userId: string, query: PageQuery): Promise<Page<VideoViewModel>> {
    const q = keysetQuery<Prisma.VideoSaveWhereInput, JoinOrder>({
      cursor: query.cursor,
      limit: query.limit,
      idField: 'videoId',
    });
    const rows = await this.prisma.videoSave.findMany({
      where: { AND: [{ userId, video: this.visibility.videoVisibleWhere(userId) }, q.where] },
      orderBy: q.orderBy,
      take: q.take,
      select: { videoId: true, createdAt: true },
    });
    return this.renderVideos(
      rows.map((r) => ({ id: r.videoId, createdAt: r.createdAt })),
      q,
      userId,
      (r) => ({ time: r.createdAt, id: r.id }),
    );
  }

  async listLiked(userId: string, query: PageQuery): Promise<Page<VideoViewModel>> {
    const q = keysetQuery<Prisma.VideoLikeWhereInput, JoinOrder>({
      cursor: query.cursor,
      limit: query.limit,
      idField: 'videoId',
    });
    const rows = await this.prisma.videoLike.findMany({
      where: { AND: [{ userId, video: this.visibility.videoVisibleWhere(userId) }, q.where] },
      orderBy: q.orderBy,
      take: q.take,
      select: { videoId: true, createdAt: true },
    });
    return this.renderVideos(
      rows.map((r) => ({ id: r.videoId, createdAt: r.createdAt })),
      q,
      userId,
      (r) => ({ time: r.createdAt, id: r.id }),
    );
  }

  async listDrafts(userId: string, query: PageQuery): Promise<Page<VideoViewModel>> {
    const q = keysetQuery<Prisma.VideoWhereInput, VideoOrder>({
      cursor: query.cursor,
      limit: query.limit,
    });
    const rows = await this.prisma.video.findMany({
      where: { AND: [this.visibility.videoOwnerWhere(userId), { publishedAt: null }, q.where] },
      orderBy: q.orderBy,
      take: q.take,
      select: { id: true, createdAt: true },
    });
    return this.renderVideos(rows, q, userId, (r) => ({ time: r.createdAt, id: r.id }));
  }

  private async renderVideos<Row extends { id: string }>(
    rows: Row[],
    q: { limit: number },
    viewerId: string | null,
    position: (row: Row) => { time: Date; id: string },
  ): Promise<Page<VideoViewModel>> {
    const page = toCursorPage(rows, q, position);
    const items = await this.ports.videoViews(
      page.items.map((r) => r.id),
      viewerId,
    );
    return { items, nextCursor: page.nextCursor };
  }

  // ────────────────────────────── portfolio links ──────────────────────────────

  async listLinks(userId: string): Promise<PortfolioLinkDto[]> {
    const rows = await this.prisma.portfolioLink.findMany({
      where: { userId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: MAX_PORTFOLIO_LINKS,
    });
    return rows.map(toLinkDto);
  }

  async createLink(userId: string, dto: CreatePortfolioLinkDto): Promise<PortfolioLinkDto> {
    return this.prisma.$transaction(async (tx) => {
      // Serialises concurrent creates of one user so the cap cannot be exceeded.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`portfolio:${userId}`}, 0))`;
      const agg = await tx.portfolioLink.aggregate({
        where: { userId },
        _count: { _all: true },
        _max: { sortOrder: true },
      });
      if (agg._count._all >= MAX_PORTFOLIO_LINKS) {
        throw ApiException.validation([
          { field: 'links', message: `At most ${MAX_PORTFOLIO_LINKS} portfolio links are allowed` },
        ]);
      }
      const row = await tx.portfolioLink.create({
        data: {
          userId,
          title: dto.title,
          url: dto.url,
          kind: dto.kind ?? null,
          sortOrder: dto.sortOrder ?? (agg._max.sortOrder ?? -1) + 1,
        },
      });
      return toLinkDto(row);
    });
  }

  async updateLink(
    userId: string,
    id: string,
    dto: UpdatePortfolioLinkDto,
  ): Promise<PortfolioLinkDto> {
    const updated = await this.prisma.portfolioLink.updateManyAndReturn({
      where: { id, userId },
      data: {
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.url !== undefined && { url: dto.url }),
        ...(dto.kind !== undefined && { kind: dto.kind }),
        ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }),
      },
    });
    if (updated.length === 0) throw ApiException.notFound('Portfolio link not found');
    return toLinkDto(updated[0]);
  }

  async deleteLink(userId: string, id: string): Promise<void> {
    const removed = await this.prisma.portfolioLink.deleteMany({ where: { id, userId } });
    if (removed.count === 0) throw ApiException.notFound('Portfolio link not found');
  }
}

const toLinkDto = (row: {
  id: string;
  title: string;
  url: string;
  kind: string | null;
  sortOrder: number;
}): PortfolioLinkDto => ({
  id: row.id,
  title: row.title,
  url: row.url,
  kind: row.kind,
  sortOrder: row.sortOrder,
});
