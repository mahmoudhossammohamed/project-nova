import { Injectable } from '@nestjs/common';
import { MediaUrlService } from '../../common/media';
import { FeaturePortsService } from '../../common/ports';
import { UserPresenter, userSummarySelect, type UserSummaryDto } from '../../common/presenters';
import { VisibilityService } from '../../common/privacy';
import { Prisma, PrismaService } from '../../database';
import { ProjectPresenter, projectSelect } from '../projects';
import type { MessageMediaDto, MessageViewDto } from './dto/messaging.dto';

export const messageInclude = {
  replyTo: {
    select: { id: true, senderId: true, type: true, body: true, createdAt: true, deletedAt: true },
  },
} satisfies Prisma.MessageInclude;

export type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

const REPLY_PREVIEW_CHARS = 100;

interface MediaMeta {
  mimeType?: string;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
}

export interface PresentMessageOptions {
  /** Replies pointing to messages older than this are blanked (conversation cleared by the reader). */
  clearedAt?: Date | null;
}

/**
 * Renders `MessageView`s (contract §2) **for one reader**: private chat media gets a URL signed now,
 * shared videos/projects/profiles are re-authorised with the reader's visibility (a recipient who cannot
 * see the entity gets `null` – the client shows a placeholder), tombstones carry no content.
 */
@Injectable()
export class MessagePresenter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaUrlService,
    private readonly visibility: VisibilityService,
    private readonly users: UserPresenter,
    private readonly projects: ProjectPresenter,
    private readonly ports: FeaturePortsService,
  ) {}

  async toViews(
    rows: MessageRow[],
    readerId: string,
    options: PresentMessageOptions = {},
  ): Promise<MessageViewDto[]> {
    if (rows.length === 0) return [];
    const live = rows.filter((r) => !r.deletedAt);
    const [videos, projects, users, mediaUrls] = await Promise.all([
      this.sharedVideos(live, readerId),
      this.sharedProjects(live, readerId),
      this.sharedUsers(live, readerId),
      this.media.urls(live.map((r) => r.mediaKey)),
    ]);

    return rows.map((row) => {
      const deleted = row.deletedAt !== null;
      return {
        id: row.id,
        conversationId: row.conversationId,
        senderId: row.senderId,
        clientMessageId: row.senderId === readerId ? row.clientMessageId : null,
        type: row.type,
        body: deleted ? null : row.body,
        media: deleted ? null : this.mediaView(row, mediaUrls),
        sharedVideo: deleted || !row.sharedVideoId ? null : (videos.get(row.sharedVideoId) ?? null),
        sharedProject:
          deleted || !row.sharedProjectId ? null : (projects.get(row.sharedProjectId) ?? null),
        sharedUser: deleted || !row.sharedUserId ? null : (users.get(row.sharedUserId) ?? null),
        replyTo: this.replyView(row, options),
        status: row.readAt ? 'READ' : row.deliveredAt ? 'DELIVERED' : 'SENT',
        createdAt: row.createdAt.toISOString(),
        deliveredAt: row.deliveredAt?.toISOString() ?? null,
        readAt: row.readAt?.toISOString() ?? null,
        isDeleted: deleted,
      };
    });
  }

  async toView(row: MessageRow, readerId: string, options?: PresentMessageOptions) {
    return (await this.toViews([row], readerId, options))[0]!;
  }

  private mediaView(row: MessageRow, urls: Map<string, string>): MessageMediaDto | null {
    if (!row.mediaKey) return null;
    const url = urls.get(row.mediaKey);
    if (!url) return null;
    const meta = (row.mediaMeta ?? {}) as MediaMeta;
    return {
      url,
      thumbnailUrl: null,
      mimeType: meta.mimeType ?? 'application/octet-stream',
      width: meta.width ?? null,
      height: meta.height ?? null,
      durationMs: meta.durationMs ?? null,
    };
  }

  private replyView(row: MessageRow, options: PresentMessageOptions): MessageViewDto['replyTo'] {
    const reply = row.replyTo;
    if (!reply) return null;
    const hidden = options.clearedAt ? reply.createdAt <= options.clearedAt : false;
    const blank = hidden || reply.deletedAt !== null;
    return {
      id: reply.id,
      senderId: reply.senderId,
      type: reply.type,
      bodyPreview: blank || !reply.body ? null : reply.body.slice(0, REPLY_PREVIEW_CHARS),
    };
  }

  private async sharedVideos(rows: MessageRow[], readerId: string) {
    const ids = [...new Set(rows.flatMap((r) => (r.sharedVideoId ? [r.sharedVideoId] : [])))];
    const result = new Map<string, Record<string, unknown>>();
    if (ids.length === 0 || !this.ports.hasVideoViews()) return result;
    const allowed = await this.prisma.video.findMany({
      where: { AND: [{ id: { in: ids } }, this.visibility.videoVisibleWhere(readerId)] },
      select: { id: true },
    });
    const views = await this.ports.videoViews(
      allowed.map((v) => v.id),
      readerId,
    );
    for (const view of views) result.set(view.id, view as unknown as Record<string, unknown>);
    return result;
  }

  private async sharedProjects(rows: MessageRow[], readerId: string) {
    const ids = [...new Set(rows.flatMap((r) => (r.sharedProjectId ? [r.sharedProjectId] : [])))];
    const result = new Map<string, Record<string, unknown>>();
    if (ids.length === 0) return result;
    const projectRows = await this.prisma.project.findMany({
      where: { AND: [{ id: { in: ids } }, this.visibility.projectVisibleWhere(readerId)] },
      select: projectSelect(readerId),
    });
    const views = await this.projects.toViews(projectRows, readerId);
    for (const view of views) result.set(view.id, view as unknown as Record<string, unknown>);
    return result;
  }

  private async sharedUsers(rows: MessageRow[], readerId: string) {
    const ids = [...new Set(rows.flatMap((r) => (r.sharedUserId ? [r.sharedUserId] : [])))];
    const result = new Map<string, UserSummaryDto>();
    if (ids.length === 0) return result;
    const users = await this.prisma.user.findMany({
      where: { AND: [{ id: { in: ids } }, this.visibility.userVisibleWhere(readerId)] },
      select: userSummarySelect,
    });
    for (const summary of await this.users.toSummary(users, readerId))
      result.set(summary.id, summary);
    return result;
  }
}
