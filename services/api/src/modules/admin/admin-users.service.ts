import { Injectable } from '@nestjs/common';
import { Prisma, UserStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { ApiException } from '../../common/errors';
import { adminPageArgs, toAdminPage } from '../../common/pagination';
import { MediaUrlService } from '../../common/media/media-url.service';
import { UserMiniPresenter } from '../../common/presenters';
import { EnforcementService, type Actor, type ClientInfo } from '../moderation/enforcement.service';
import { ModerationViewsService } from '../moderation/moderation-views.service';
import { VerificationService } from './verification.service';
import type {
  AdminUserListQueryDto,
  BanUserDto,
  RestrictUserDto,
  ChangeRoleDto,
  RestoreUserDto,
  SuspendUserDto,
} from './dto/admin-users.dto';
import type { UserRole } from '../../generated/prisma/client';

function userOrderBy(
  sort: string | undefined,
  d: 'asc' | 'desc',
): Prisma.UserOrderByWithRelationInput {
  switch (sort) {
    case 'lastActiveAt':
      return { lastActiveAt: { sort: d, nulls: 'last' } };
    case 'followersCount':
      return { profile: { followersCount: d } };
    case 'videosCount':
      return { profile: { videosCount: d } };
    case 'username':
      return { username: d };
    default:
      return { createdAt: d };
  }
}

const rowSelect = {
  id: true,
  username: true,
  email: true,
  role: true,
  status: true,
  isVerified: true,
  emailVerifiedAt: true,
  lastActiveAt: true,
  createdAt: true,
  profile: {
    select: { displayName: true, avatarKey: true, followersCount: true, videosCount: true },
  },
} satisfies Prisma.UserSelect;
type RowSource = Prisma.UserGetPayload<{ select: typeof rowSelect }>;

/** `/admin/users*`: listing, detail, activity and the sanction / role / verification actions. */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaUrlService,
    private readonly users: UserMiniPresenter,
    private readonly enforcement: EnforcementService,
    private readonly views: ModerationViewsService,
    private readonly verification: VerificationService,
  ) {}

  private async toRows(users: RowSource[]) {
    const urls = await this.media.urls(users.map((u) => u.profile?.avatarKey));
    return users.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.profile?.displayName ?? null,
      email: u.email,
      avatarUrl: u.profile?.avatarKey ? (urls.get(u.profile.avatarKey) ?? null) : null,
      role: u.role,
      status: u.status,
      isVerified: u.isVerified,
      emailVerified: u.emailVerifiedAt !== null,
      followersCount: u.profile?.followersCount ?? 0,
      videosCount: u.profile?.videosCount ?? 0,
      lastActiveAt: u.lastActiveAt?.toISOString() ?? null,
      createdAt: u.createdAt.toISOString(),
    }));
  }

  async list(query: AdminUserListQueryDto) {
    const q = query.q?.trim();
    const where: Prisma.UserWhereInput = {
      ...(query.status ? { status: query.status } : { status: { not: UserStatus.DELETED } }),
      ...(query.role ? { role: query.role } : {}),
      ...(query.verified !== undefined ? { isVerified: query.verified } : {}),
      ...(q
        ? {
            OR: [
              { username: { contains: q.toLowerCase(), mode: 'insensitive' } },
              { email: { contains: q.toLowerCase(), mode: 'insensitive' } },
              { profile: { displayName: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const dir = query.order ?? 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take,
        select: rowSelect,
        orderBy: [userOrderBy(query.sort, dir), { id: dir }],
      }),
      this.prisma.user.count({ where }),
    ]);
    return toAdminPage(await this.toRows(rows), total, page, pageSize);
  }

  async detail(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        ...rowSelect,
        statusReason: true,
        suspendedUntil: true,
        isPrivate: true,
        verifiedAt: true,
        deletionScheduledAt: true,
        profile: {
          select: {
            displayName: true,
            avatarKey: true,
            followersCount: true,
            followingCount: true,
            videosCount: true,
            likesReceived: true,
            bio: true,
            location: true,
            website: true,
            professionalTitle: true,
          },
        },
      },
    });
    if (!user) throw ApiException.notFound('User not found');
    const [row] = await this.toRows([user]);
    const [
      comments,
      reportsFiled,
      reportsAgainst,
      openReports,
      actions,
      openReportRows,
      latestVerification,
    ] = await Promise.all([
      this.prisma.comment.count({ where: { authorId: id, deletedAt: null } }),
      this.prisma.report.count({ where: { reporterId: id } }),
      this.prisma.report.count({ where: { targetUserId: id } }),
      this.prisma.report.count({
        where: { targetUserId: id, case: { status: { not: 'RESOLVED' } } },
      }),
      this.prisma.moderationAction.findMany({
        where: { targetUserId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 10,
      }),
      this.prisma.report.findMany({
        where: { targetUserId: id, case: { status: { not: 'RESOLVED' } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
      }),
      this.prisma.verificationRequest.findFirst({
        where: { userId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    const minis = await this.users.byIds([
      ...actions.flatMap((a) => [a.moderatorId, a.targetUserId]),
      ...openReportRows.map((r) => r.reporterId),
    ]);
    return {
      ...row,
      statusReason: user.statusReason,
      suspendedUntil: user.suspendedUntil?.toISOString() ?? null,
      isPrivate: user.isPrivate,
      verifiedAt: user.verifiedAt?.toISOString() ?? null,
      deletionScheduledAt: user.deletionScheduledAt?.toISOString() ?? null,
      profile: {
        bio: user.profile?.bio ?? null,
        location: user.profile?.location ?? null,
        website: user.profile?.website ?? null,
        professionalTitle: user.profile?.professionalTitle ?? null,
      },
      counts: {
        followers: user.profile?.followersCount ?? 0,
        following: user.profile?.followingCount ?? 0,
        videos: user.profile?.videosCount ?? 0,
        comments,
        likesReceived: user.profile?.likesReceived ?? 0,
        reportsFiled,
        reportsAgainst,
        openReports,
      },
      recentActions: this.views.actions(actions, minis),
      openReports: this.views.reports(openReportRows, minis),
      verification: latestVerification
        ? await this.verification.toAdminView(latestVerification)
        : null,
    };
  }

  /**
   * Timeline of what the user did and what staff did to them: own (non-admin) audit entries, moderation
   * actions against them, videos and comments they created. One UNION query, newest first.
   */
  async activity(id: string, query: AdminUserListQueryDto) {
    const exists = await this.prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw ApiException.notFound('User not found');
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const union = Prisma.sql`
      SELECT a.id::text AS id, 'audit' AS type, a.action AS action, NULL::text AS summary,
             a."entityType" AS "entityType", a."entityId" AS "entityId", a.metadata AS metadata, a."createdAt" AS "createdAt"
        FROM audit_logs a WHERE a."actorId" = ${id}::uuid AND a.action NOT LIKE 'admin.%'
      UNION ALL
      SELECT m.id::text, 'moderation', 'moderation.' || lower(m.action::text), m.reason,
             lower(m."targetType"::text), m."targetId", '{}'::jsonb, m."createdAt"
        FROM moderation_actions m WHERE m."targetUserId" = ${id}::uuid
      UNION ALL
      SELECT v.id::text, 'video', 'video.create', left(v.caption, 120), 'video', v.id::text, '{}'::jsonb, v."createdAt"
        FROM videos v WHERE v."authorId" = ${id}::uuid
      UNION ALL
      SELECT c.id::text, 'comment', 'comment.create', left(c.body, 120), 'comment', c.id::text, '{}'::jsonb, c."createdAt"
        FROM comments c WHERE c."authorId" = ${id}::uuid`;
    const [rows, totals] = await Promise.all([
      this.prisma.$queryRaw<Array<Record<string, unknown> & { createdAt: Date }>>`
        SELECT * FROM (${union}) t ORDER BY t."createdAt" DESC, t.id DESC LIMIT ${take} OFFSET ${skip}`,
      this.prisma.$queryRaw<
        Array<{ total: number }>
      >`SELECT count(*)::int AS total FROM (${union}) t`,
    ]);
    return toAdminPage(
      rows.map((r) => ({ ...r, metadata: r.metadata ?? {}, createdAt: r.createdAt.toISOString() })),
      totals[0]?.total ?? 0,
      page,
      pageSize,
    );
  }

  suspend(actor: Actor, id: string, dto: SuspendUserDto, client: ClientInfo) {
    return this.mutate(id, (tx) =>
      this.enforcement.applySuspend(
        tx,
        actor,
        id,
        { reason: dto.reason, until: dto.until ?? null },
        { client },
      ),
    );
  }

  ban(actor: Actor, id: string, dto: BanUserDto, client: ClientInfo) {
    return this.mutate(id, (tx) => this.enforcement.applyBan(tx, actor, id, dto, { client }));
  }

  restrict(actor: Actor, id: string, dto: RestrictUserDto, client: ClientInfo) {
    return this.mutate(id, (tx) => this.enforcement.applyRestrict(tx, actor, id, dto, { client }));
  }

  revokeSessions(actor: Actor, id: string, client: ClientInfo) {
    return this.mutate(id, (tx) => this.enforcement.applyRevokeSessions(tx, actor, id, { client }));
  }

  restore(actor: Actor, id: string, dto: RestoreUserDto, client: ClientInfo) {
    return this.mutate(id, (tx) =>
      this.enforcement.applyRestoreUser(tx, actor, id, dto, { client }),
    );
  }

  changeRole(actor: Actor, id: string, dto: ChangeRoleDto, client: ClientInfo) {
    return this.mutate(id, (tx) =>
      this.enforcement.applyRoleChange(tx, actor, id, dto.role as UserRole, { client }),
    );
  }

  verify(actor: Actor, id: string, client: ClientInfo) {
    return this.mutate(id, (tx) =>
      this.enforcement.applyVerification(tx, actor, id, true, { client }),
    );
  }

  revokeVerification(actor: Actor, id: string, client: ClientInfo) {
    return this.mutate(id, (tx) =>
      this.enforcement.applyVerification(tx, actor, id, false, { client }),
    );
  }

  private async mutate(
    id: string,
    work: (
      tx: Prisma.TransactionClient,
    ) => Promise<{ actionId: string; after: Array<() => Promise<void>> }>,
  ) {
    await this.enforcement.run(async (tx) => {
      const applied = await work(tx);
      return { result: undefined, after: applied.after };
    });
    return this.detail(id);
  }
}
