import { Injectable, Logger } from '@nestjs/common';
import { type Locale, DEFAULT_LOCALE } from '../../common/http/locale';
import { MediaUrlService } from '../../common/media';
import { type VideoViewsPort } from '../../common/ports';
import { UserPresenter, userSummarySelect } from '../../common/presenters';
import { PrismaService } from '../../database';
import {
  ModerationStatus,
  Prisma,
  ProcessingStatus,
  Visibility,
} from '../../generated/prisma/client';
import type { CategoryViewDto, VideoViewDto } from './dto/video-views.dto';

/** Prisma `include` every query feeding `VideoPresenter.toViews` must use. */
export const videoViewInclude = {
  author: { select: userSummarySelect },
  category: true,
  hashtags: { select: { hashtag: { select: { tag: true } } } },
} satisfies Prisma.VideoInclude;
export type VideoViewSource = Prisma.VideoGetPayload<{ include: typeof videoViewInclude }>;

export interface PresentVideoOptions {
  /** Locale for category names (`Accept-Language`); default `en`. */
  locale?: Locale;
  /** Adds `processingStatus`, `processingError`, `moderationStatus` for everyone (admin tooling). Owners always get them. */
  includeInternal?: boolean;
}

/** Localised `CategoryView` (shared by `/categories` and `VideoView.category`). */
export function toCategoryView(
  category: {
    id: string;
    slug: string;
    name: string;
    description: string | null;
    translations: Prisma.JsonValue;
  },
  iconUrl: string | null,
  locale: Locale = DEFAULT_LOCALE,
): CategoryViewDto {
  const translations =
    typeof category.translations === 'object' &&
    category.translations !== null &&
    !Array.isArray(category.translations)
      ? (category.translations as Record<string, unknown>)
      : {};
  const entry = translations[locale];
  const localised =
    typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      ? (entry as Record<string, unknown>)
      : {};
  const str = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value : null;
  return {
    id: category.id,
    slug: category.slug,
    name: str(localised.name) ?? category.name,
    description: str(localised.description) ?? category.description,
    iconUrl,
  };
}

/**
 * Builds the contract `VideoView` (§2) for any module that lists videos (feed, search, profiles, share,
 * messaging, projects, admin). The presenter only **renders**: callers decide which videos the viewer may
 * see (`VisibilityService.videoVisibleWhere`) and load rows with `videoViewInclude`.
 *
 * Everything is resolved in batches (authors + viewer relations, category icons, liked/saved flags,
 * playback URLs) – pass whole pages, never call it per row. Implements `VIDEO_VIEWS_PORT`, so modules that
 * must not import `VideosModule` can use `FeaturePortsService.videoViews(ids, viewerId)`.
 */
@Injectable()
export class VideoPresenter implements VideoViewsPort {
  private readonly logger = new Logger(VideoPresenter.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserPresenter,
    private readonly media: MediaUrlService,
  ) {}

  /** `VideoView[]` in the order of `videos`. */
  async toViews(
    videos: VideoViewSource[],
    viewerId: string | null = null,
    options: PresentVideoOptions = {},
  ): Promise<VideoViewDto[]> {
    if (videos.length === 0) return [];
    const locale = options.locale ?? DEFAULT_LOCALE;
    const ids = videos.map((video) => video.id);

    const [authors, likedIds, savedIds, iconUrls, thumbnails] = await Promise.all([
      this.users.toSummary(
        videos.map((video) => video.author),
        viewerId,
      ),
      viewerId ? this.flaggedIds('videoLike', viewerId, ids) : Promise.resolve(new Set<string>()),
      viewerId ? this.flaggedIds('videoSave', viewerId, ids) : Promise.resolve(new Set<string>()),
      this.media.urls(videos.map((video) => video.category?.iconKey)),
      this.media.urls(videos.map((video) => video.coverKey ?? video.thumbnailKey)),
    ]);

    const playbacks = await Promise.all(videos.map((video) => this.playbackUrls(video)));

    return videos.map((video, index) => {
      const author = authors[index];
      const isOwner = viewerId !== null && viewerId === video.authorId;
      const thumbnailKey = video.coverKey ?? video.thumbnailKey;
      const view: VideoViewDto = {
        id: video.id,
        author,
        caption: video.caption,
        description: video.description,
        hashtags: video.hashtags.map((entry) => entry.hashtag.tag).sort(),
        category: video.category
          ? toCategoryView(
              video.category,
              video.category.iconKey ? (iconUrls.get(video.category.iconKey) ?? null) : null,
              locale,
            )
          : null,
        visibility: video.visibility,
        allowComments: video.allowComments,
        sound: {
          title: video.soundTitle,
          artist: video.soundArtist,
          isOriginal: !video.soundTitle && !video.soundArtist,
        },
        playback: {
          hlsUrl: playbacks[index].hlsUrl,
          mp4Url: playbacks[index].mp4Url,
          thumbnailUrl: thumbnailKey ? (thumbnails.get(thumbnailKey) ?? null) : null,
          durationMs: video.durationMs,
          width: video.width,
          height: video.height,
          aspectRatio:
            video.width && video.height
              ? Math.round((video.width / video.height) * 1000) / 1000
              : null,
        },
        stats: {
          views: video.viewsCount,
          likes: video.likesCount,
          comments: video.commentsCount,
          shares: video.sharesCount,
          saves: video.savesCount,
        },
        viewer: {
          liked: likedIds.has(video.id),
          saved: savedIds.has(video.id),
          isFollowingAuthor: author.viewer?.isFollowing ?? false,
          isOwner,
        },
        isPublished: video.publishedAt !== null,
        publishedAt: video.publishedAt?.toISOString() ?? null,
        createdAt: video.createdAt.toISOString(),
      };
      if (isOwner || options.includeInternal) {
        view.processingStatus = video.processingStatus;
        view.processingError = video.processingError;
        view.moderationStatus = video.moderationStatus;
      }
      return view;
    });
  }

  async toView(
    video: VideoViewSource,
    viewerId: string | null = null,
    options: PresentVideoOptions = {},
  ): Promise<VideoViewDto> {
    const [view] = await this.toViews([video], viewerId, options);
    return view;
  }

  /**
   * Loads and renders videos by id, keeping the order of `ids` (unknown and soft-deleted ids are skipped).
   * **No visibility check** – only pass ids that were selected with `VisibilityService`.
   */
  async viewsByIds(
    ids: string[],
    viewerId: string | null,
    options: PresentVideoOptions = {},
  ): Promise<VideoViewDto[]> {
    if (ids.length === 0) return [];
    const unique = [...new Set(ids)];
    const rows = await this.prisma.video.findMany({
      where: { id: { in: unique }, deletedAt: null },
      include: videoViewInclude,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const ordered = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    return this.toViews(ordered, viewerId, options);
  }

  private async flaggedIds(
    table: 'videoLike' | 'videoSave',
    userId: string,
    videoIds: string[],
  ): Promise<Set<string>> {
    const delegate = table === 'videoLike' ? this.prisma.videoLike : this.prisma.videoSave;
    const rows = await (delegate as typeof this.prisma.videoLike).findMany({
      where: { userId, videoId: { in: videoIds } },
      select: { videoId: true },
    });
    return new Set(rows.map((row) => row.videoId));
  }

  /**
   * Playback URLs minted per response (never stored):
   *  - public + published + not moderated → stable public/CDN URLs,
   *  - everything else (followers/private visibility, private accounts, drafts shown to their owner) →
   *    prefix-signed URLs that expire after `MEDIA_URL_TTL_SECONDS` (docs/architecture/VIDEO_PIPELINE.md §4).
   * Videos that are not `READY` have no playback URLs.
   */
  private async playbackUrls(
    video: VideoViewSource,
  ): Promise<{ hlsUrl: string | null; mp4Url: string | null }> {
    if (video.processingStatus !== ProcessingStatus.READY) return { hlsUrl: null, mp4Url: null };
    const isPublic =
      video.visibility === Visibility.PUBLIC &&
      !video.author.isPrivate &&
      video.publishedAt !== null &&
      video.moderationStatus === ModerationStatus.ACTIVE;
    if (isPublic) {
      return {
        hlsUrl: await this.media.url(video.hlsMasterKey),
        mp4Url: await this.media.url(video.mp4Key),
      };
    }
    const prefix = `videos/${video.id}/`;
    const sign = async (key: string | null): Promise<string | null> => {
      if (!key) return null;
      try {
        return await this.media.prefixReadUrl(prefix, key);
      } catch (err) {
        this.logger.warn(`Cannot sign ${key}: ${String(err)}`);
        return this.media.url(key);
      }
    };
    return { hlsUrl: await sign(video.hlsMasterKey), mp4Url: await sign(video.mp4Key) };
  }
}
