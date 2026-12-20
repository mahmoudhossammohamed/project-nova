import { Injectable } from '@nestjs/common';
import { MediaUrlService } from '../../common/media';
import { FeaturePortsService, type VideoViewModel } from '../../common/ports';
import { UserPresenter, userSummarySelect } from '../../common/presenters';
import { VisibilityService } from '../../common/privacy';
import { Prisma, PrismaService } from '../../database';
import type { ProjectViewDto } from './dto/project.dto';

/** Prisma `select` every `ProjectView` needs; use it for any query whose rows go through `ProjectPresenter`. */
export const projectSelect = (viewerId: string | null) =>
  ({
    id: true,
    ownerId: true,
    name: true,
    description: true,
    skills: true,
    externalUrl: true,
    completedAt: true,
    visibility: true,
    isFeatured: true,
    likesCount: true,
    createdAt: true,
    owner: { select: userSummarySelect },
    images: {
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, key: true, caption: true },
    },
    videos: { orderBy: { sortOrder: 'asc' }, select: { videoId: true } },
    ...(viewerId ? { likes: { where: { userId: viewerId }, select: { userId: true } } } : {}),
  }) satisfies Prisma.ProjectSelect;

export type ProjectRow = Prisma.ProjectGetPayload<{ select: ReturnType<typeof projectSelect> }> & {
  likes?: Array<{ userId: string }>;
};

/**
 * Renders `ProjectView`s (contract §2) for a page of rows in a constant number of queries
 * (owners, image URLs, viewer likes already joined; videos resolved once for the whole page).
 * Rows must already be authorised by the caller (`VisibilityService.projectVisibleWhere`).
 */
@Injectable()
export class ProjectPresenter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserPresenter,
    private readonly media: MediaUrlService,
    private readonly visibility: VisibilityService,
    private readonly ports: FeaturePortsService,
  ) {}

  async toViews(rows: ProjectRow[], viewerId: string | null): Promise<ProjectViewDto[]> {
    if (rows.length === 0) return [];
    const owners = await this.users.toSummary(
      [...new Map(rows.map((r) => [r.owner.id, r.owner])).values()],
      viewerId,
    );
    const ownerById = new Map(owners.map((o) => [o.id, o]));
    const urls = await this.media.urls(rows.flatMap((r) => r.images.map((i) => i.key)));
    const videosById = await this.videosFor(rows, viewerId);

    return rows.map((row) => ({
      id: row.id,
      owner: ownerById.get(row.ownerId)!,
      name: row.name,
      description: row.description,
      skills: row.skills,
      externalUrl: row.externalUrl,
      completedAt: row.completedAt?.toISOString() ?? null,
      visibility: row.visibility,
      isFeatured: row.isFeatured,
      images: row.images.flatMap((img) => {
        const url = urls.get(img.key);
        return url ? [{ id: img.id, url, caption: img.caption }] : [];
      }),
      videos: row.videos.flatMap((v) => {
        const view = videosById.get(v.videoId);
        return view ? [view] : [];
      }),
      likesCount: row.likesCount,
      viewer: { liked: (row.likes?.length ?? 0) > 0, isOwner: viewerId === row.ownerId },
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async toView(row: ProjectRow, viewerId: string | null): Promise<ProjectViewDto> {
    return (await this.toViews([row], viewerId))[0];
  }

  /** Linked videos the viewer may see (the owner sees all of their own non-deleted videos). */
  private async videosFor(rows: ProjectRow[], viewerId: string | null) {
    const ids = [...new Set(rows.flatMap((r) => r.videos.map((v) => v.videoId)))];
    if (ids.length === 0) return new Map<string, VideoViewModel>();
    const allowed = await this.prisma.video.findMany({
      where: {
        AND: [
          { id: { in: ids } },
          {
            OR: [
              this.visibility.videoVisibleWhere(viewerId),
              ...(viewerId ? [this.visibility.videoOwnerWhere(viewerId)] : []),
            ],
          },
        ],
      },
      select: { id: true },
    });
    const views = await this.ports.videoViews(
      allowed.map((v) => v.id),
      viewerId,
    );
    return new Map(views.map((v) => [v.id, v]));
  }
}
