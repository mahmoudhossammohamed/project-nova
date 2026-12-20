import { Injectable } from '@nestjs/common';
import type { Page } from '@nova/shared-contracts';
import { keysetQuery, toCursorPage, type CursorPageQueryDto } from '../../common/pagination';
import { UserPresenter, userSummarySelect, type UserSummaryDto } from '../../common/presenters';
import { VisibilityService } from '../../common/privacy';
import { PrismaService, Prisma } from '../../database';
import { FollowRequestStatus } from '../../generated/prisma/client';
import type { FollowRequestViewDto } from './dto/social.dto';
import { UserAccessService } from './user-access.service';

type FollowWhere = Prisma.FollowWhereInput;
type FollowOrder = Prisma.FollowOrderByWithRelationInput;

/** Cursor-paginated read models of the follow graph (one summary batch per page, no N+1). */
@Injectable()
export class SocialListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly access: UserAccessService,
    private readonly presenter: UserPresenter,
  ) {}

  /** Accepted followers of `userId`; private accounts: the owner and their followers only. */
  async followers(
    userId: string,
    query: CursorPageQueryDto,
    viewerId: string | null,
  ): Promise<Page<UserSummaryDto>> {
    await this.access.requireContent(viewerId, userId);
    const q = keysetQuery<FollowWhere, FollowOrder>({
      cursor: query.cursor,
      limit: query.limit,
      idField: 'followerId',
    });
    const rows = await this.prisma.follow.findMany({
      where: {
        AND: [
          { followingId: userId, follower: this.visibility.userVisibleWhere(viewerId) },
          q.where,
        ],
      },
      orderBy: q.orderBy,
      take: q.take,
      select: { createdAt: true, followerId: true, follower: { select: userSummarySelect } },
    });
    return this.summaries(
      rows,
      q,
      (row) => ({ time: row.createdAt, id: row.followerId }),
      (row) => row.follower,
      viewerId,
    );
  }

  /** Accounts `userId` follows; same privacy rule as `followers`. */
  async following(
    userId: string,
    query: CursorPageQueryDto,
    viewerId: string | null,
  ): Promise<Page<UserSummaryDto>> {
    await this.access.requireContent(viewerId, userId);
    const q = keysetQuery<FollowWhere, FollowOrder>({
      cursor: query.cursor,
      limit: query.limit,
      idField: 'followingId',
    });
    const rows = await this.prisma.follow.findMany({
      where: {
        AND: [
          { followerId: userId, following: this.visibility.userVisibleWhere(viewerId) },
          q.where,
        ],
      },
      orderBy: q.orderBy,
      take: q.take,
      select: { createdAt: true, followingId: true, following: { select: userSummarySelect } },
    });
    return this.summaries(
      rows,
      q,
      (row) => ({ time: row.createdAt, id: row.followingId }),
      (row) => row.following,
      viewerId,
    );
  }

  /** People the viewer follows who follow `userId`. */
  async mutualFollowers(
    userId: string,
    query: CursorPageQueryDto,
    viewerId: string,
  ): Promise<Page<UserSummaryDto>> {
    await this.access.resolve(viewerId, userId);
    if (userId === viewerId) return { items: [], nextCursor: null };
    const q = keysetQuery<FollowWhere, FollowOrder>({
      cursor: query.cursor,
      limit: query.limit,
      idField: 'followerId',
    });
    const rows = await this.prisma.follow.findMany({
      where: {
        AND: [
          {
            followingId: userId,
            follower: {
              AND: [
                this.visibility.userVisibleWhere(viewerId),
                { followers: { some: { followerId: viewerId } } },
              ],
            },
          },
          q.where,
        ],
      },
      orderBy: q.orderBy,
      take: q.take,
      select: { createdAt: true, followerId: true, follower: { select: userSummarySelect } },
    });
    return this.summaries(
      rows,
      q,
      (row) => ({ time: row.createdAt, id: row.followerId }),
      (row) => row.follower,
      viewerId,
    );
  }

  /** Users the caller blocked (newest first). Blocked accounts of any status are listed so they can be unblocked. */
  async blocks(viewerId: string, query: CursorPageQueryDto): Promise<Page<UserSummaryDto>> {
    const q = keysetQuery<Prisma.BlockWhereInput, Prisma.BlockOrderByWithRelationInput>({
      cursor: query.cursor,
      limit: query.limit,
      idField: 'blockedId',
    });
    const rows = await this.prisma.block.findMany({
      where: { AND: [{ blockerId: viewerId }, q.where] },
      orderBy: q.orderBy,
      take: q.take,
      select: { createdAt: true, blockedId: true, blocked: { select: userSummarySelect } },
    });
    return this.summaries(
      rows,
      q,
      (row) => ({ time: row.createdAt, id: row.blockedId }),
      (row) => row.blocked,
      viewerId,
    );
  }

  /** Incoming pending follow requests of the caller. */
  async incomingRequests(
    viewerId: string,
    query: CursorPageQueryDto,
  ): Promise<Page<FollowRequestViewDto>> {
    const q = keysetQuery<
      Prisma.FollowRequestWhereInput,
      Prisma.FollowRequestOrderByWithRelationInput
    >({ cursor: query.cursor, limit: query.limit });
    const rows = await this.prisma.followRequest.findMany({
      where: {
        AND: [
          {
            targetId: viewerId,
            status: FollowRequestStatus.PENDING,
            requester: this.visibility.userVisibleWhere(viewerId),
          },
          q.where,
        ],
      },
      orderBy: q.orderBy,
      take: q.take,
      select: { id: true, createdAt: true, requester: { select: userSummarySelect } },
    });
    const hasMore = rows.length > q.limit;
    const pageRows = hasMore ? rows.slice(0, q.limit) : rows;
    const summaries = await this.presenter.toSummary(
      pageRows.map((row) => row.requester),
      viewerId,
    );
    const page = toCursorPage(
      rows,
      q,
      (row) => ({ time: row.createdAt, id: row.id }),
      (row) => row,
    );
    return {
      items: page.items.map((row, index) => ({
        id: row.id,
        requester: summaries[index],
        createdAt: row.createdAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }

  private async summaries<Row>(
    rows: Row[],
    q: { limit: number },
    position: (row: Row) => { time: Date; id: string },
    user: (row: Row) => Parameters<UserPresenter['toSummaryOne']>[0],
    viewerId: string | null,
  ): Promise<Page<UserSummaryDto>> {
    const page = toCursorPage(rows, q, position);
    const summaries = await this.presenter.toSummary(page.items.map(user), viewerId);
    return { items: summaries, nextCursor: page.nextCursor };
  }
}
