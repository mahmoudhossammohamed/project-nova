import { Injectable } from '@nestjs/common';
import type {
  AutoFlag,
  ModerationAction,
  ModerationNote,
  Report,
  ReportTargetType,
} from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { MediaUrlService } from '../../common/media/media-url.service';
import { UserMiniPresenter, type UserMini } from '../../common/presenters';

export interface CaseTargetView {
  type: ReportTargetType;
  id: string;
  exists: boolean;
  status: string | null;
  title: string | null;
  excerpt: string | null;
  thumbnailUrl: string | null;
  author: UserMini | null;
}

const trim = (text: string | null | undefined, max = 300) =>
  text ? (text.length > max ? `${text.slice(0, max)}…` : text) : null;

/** Maps moderation rows to the admin view models (docs/api/ADMIN_API_VIEWS.md §3). */
@Injectable()
export class ModerationViewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserMiniPresenter,
    private readonly media: MediaUrlService,
  ) {}

  actions(rows: ModerationAction[], minis: Map<string, UserMini>) {
    return rows.map((a) => ({
      id: a.id,
      caseId: a.caseId,
      moderator: minis.get(a.moderatorId) ?? this.unknownUser(a.moderatorId),
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      targetUser: a.targetUserId ? (minis.get(a.targetUserId) ?? null) : null,
      reason: a.reason,
      metadata: (a.metadata ?? {}) as Record<string, unknown>,
      createdAt: a.createdAt.toISOString(),
    }));
  }

  reports(rows: Report[], minis: Map<string, UserMini>) {
    return rows.map((r) => ({
      id: r.id,
      caseId: r.caseId,
      reporter: minis.get(r.reporterId) ?? this.unknownUser(r.reporterId),
      targetType: r.targetType,
      targetId: r.targetId,
      reason: r.reason,
      details: r.details,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  flags(rows: Array<AutoFlag & { rule: { id: string; name: string } | null }>) {
    return rows.map((f) => ({
      id: f.id,
      source: f.source,
      rule: f.rule ? { id: f.rule.id, name: f.rule.name } : null,
      provider: f.provider,
      labels: Array.isArray(f.labels) ? f.labels : [],
      excerpt: f.excerpt,
      createdAt: f.createdAt.toISOString(),
    }));
  }

  notes(rows: ModerationNote[], minis: Map<string, UserMini>) {
    return rows.map((n) => ({
      id: n.id,
      author: minis.get(n.authorId) ?? this.unknownUser(n.authorId),
      body: n.body,
      createdAt: n.createdAt.toISOString(),
    }));
  }

  /** Rows whose user was deleted still need a stable shape. */
  unknownUser(id: string): UserMini {
    return { id, username: 'deleted', displayName: null, avatarUrl: null, isVerified: false };
  }

  /** Short previews of moderated targets, batched per type (one query per type present). */
  async targets(
    refs: Array<{ type: ReportTargetType; id: string }>,
  ): Promise<Map<string, CaseTargetView>> {
    const byType = (t: ReportTargetType) => [
      ...new Set(refs.filter((r) => r.type === t).map((r) => r.id)),
    ];
    const [users, videos, comments, projects, stories] = await Promise.all([
      byType('USER').length
        ? this.prisma.user.findMany({
            where: { id: { in: byType('USER') } },
            select: {
              id: true,
              username: true,
              status: true,
              profile: { select: { displayName: true, bio: true } },
            },
          })
        : [],
      byType('VIDEO').length
        ? this.prisma.video.findMany({
            where: { id: { in: byType('VIDEO') } },
            select: {
              id: true,
              authorId: true,
              caption: true,
              description: true,
              moderationStatus: true,
              thumbnailKey: true,
              coverKey: true,
            },
          })
        : [],
      byType('COMMENT').length
        ? this.prisma.comment.findMany({
            where: { id: { in: byType('COMMENT') } },
            select: { id: true, authorId: true, body: true, moderationStatus: true },
          })
        : [],
      byType('PROJECT').length
        ? this.prisma.project.findMany({
            where: { id: { in: byType('PROJECT') } },
            select: {
              id: true,
              ownerId: true,
              name: true,
              description: true,
              moderationStatus: true,
            },
          })
        : [],
      byType('STORY').length
        ? this.prisma.story.findMany({
            where: { id: { in: byType('STORY') } },
            select: {
              id: true,
              authorId: true,
              caption: true,
              moderationStatus: true,
              thumbnailKey: true,
            },
          })
        : [],
    ]);
    const minis = await this.users.byIds([
      ...users.map((u) => u.id),
      ...videos.map((v) => v.authorId),
      ...comments.map((c) => c.authorId),
      ...projects.map((p) => p.ownerId),
      ...stories.map((s) => s.authorId),
    ]);
    const thumbs = await this.media.urls([
      ...videos.map((v) => v.coverKey ?? v.thumbnailKey),
      ...stories.map((s) => s.thumbnailKey),
    ]);
    const out = new Map<string, CaseTargetView>();
    const put = (view: CaseTargetView) => out.set(`${view.type}:${view.id}`, view);
    for (const u of users) {
      put({
        type: 'USER',
        id: u.id,
        exists: true,
        status: u.status,
        title: u.profile?.displayName ?? u.username,
        excerpt: trim(u.profile?.bio),
        thumbnailUrl: null,
        author: minis.get(u.id) ?? null,
      });
    }
    for (const v of videos) {
      const key = v.coverKey ?? v.thumbnailKey;
      put({
        type: 'VIDEO',
        id: v.id,
        exists: true,
        status: v.moderationStatus,
        title: trim(v.caption, 120),
        excerpt: trim(v.description),
        thumbnailUrl: key ? (thumbs.get(key) ?? null) : null,
        author: minis.get(v.authorId) ?? null,
      });
    }
    for (const c of comments) {
      put({
        type: 'COMMENT',
        id: c.id,
        exists: true,
        status: c.moderationStatus,
        title: null,
        excerpt: trim(c.body),
        thumbnailUrl: null,
        author: minis.get(c.authorId) ?? null,
      });
    }
    for (const p of projects) {
      put({
        type: 'PROJECT',
        id: p.id,
        exists: true,
        status: p.moderationStatus,
        title: trim(p.name, 120),
        excerpt: trim(p.description),
        thumbnailUrl: null,
        author: minis.get(p.ownerId) ?? null,
      });
    }
    for (const s of stories) {
      put({
        type: 'STORY',
        id: s.id,
        exists: true,
        status: s.moderationStatus,
        title: null,
        excerpt: trim(s.caption),
        thumbnailUrl: s.thumbnailKey ? (thumbs.get(s.thumbnailKey) ?? null) : null,
        author: minis.get(s.authorId) ?? null,
      });
    }
    for (const ref of refs) {
      const key = `${ref.type}:${ref.id}`;
      if (!out.has(key)) {
        put({
          type: ref.type,
          id: ref.id,
          exists: false,
          status: null,
          title: null,
          excerpt: null,
          thumbnailUrl: null,
          author: null,
        });
      }
    }
    return out;
  }
}
