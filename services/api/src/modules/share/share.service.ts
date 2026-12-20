import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config';
import { MediaUrlService } from '../../common/media';
import { VisibilityService } from '../../common/privacy';
import { PrismaService } from '../../database';
import type { ShareMetadataDto } from './dto/share.dto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USERNAME_RE = /^[a-z0-9._]{1,30}$/;

export type ShareKind = ShareMetadataDto['type'];
const PATH: Record<ShareKind, string> = { user: 'u', video: 'v', project: 'p' };

export function truncate(value: string, max: number): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Link-preview metadata. Only content any anonymous visitor may see is described; private, removed,
 * blocked-by-moderation or unknown content yields the same generic metadata so nothing leaks (and the
 * existence of a private resource cannot be probed).
 */
@Injectable()
export class ShareService {
  private readonly genericResults = new WeakSet<ShareMetadataDto>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly media: MediaUrlService,
    private readonly config: AppConfigService,
  ) {}

  /** `true` when the metadata is the generic fallback. */
  isGeneric(meta: ShareMetadataDto): boolean {
    return this.genericResults.has(meta);
  }

  async user(rawUsername: string): Promise<ShareMetadataDto> {
    const username = rawUsername.trim().toLowerCase();
    if (!USERNAME_RE.test(username)) return this.generic('user', rawUsername);
    const user = await this.prisma.user.findFirst({
      where: { AND: [{ username }, this.visibility.userVisibleWhere(null), { isPrivate: false }] },
      select: {
        username: true,
        profile: { select: { displayName: true, bio: true, avatarKey: true } },
      },
    });
    if (!user) return this.generic('user', username);
    const name = user.profile?.displayName ?? user.username;
    return {
      type: 'user',
      url: this.url('user', user.username),
      deepLink: this.deepLink('user', user.username),
      title: truncate(`${name} (@${user.username}) on NOVA`, 90),
      description: truncate(user.profile?.bio || `Follow ${name} on NOVA.`, 200),
      imageUrl: await this.media.url(user.profile?.avatarKey),
    };
  }

  async video(id: string): Promise<ShareMetadataDto> {
    if (!UUID_RE.test(id)) return this.generic('video', id);
    const video = await this.prisma.video.findFirst({
      where: { AND: [{ id }, this.visibility.videoVisibleWhere(null)] },
      select: {
        id: true,
        caption: true,
        description: true,
        thumbnailKey: true,
        coverKey: true,
        author: { select: { username: true, profile: { select: { displayName: true } } } },
      },
    });
    if (!video) return this.generic('video', id);
    const author = video.author.profile?.displayName ?? video.author.username;
    return {
      type: 'video',
      url: this.url('video', video.id),
      deepLink: this.deepLink('video', video.id),
      title: truncate(video.caption || `Video by ${author}`, 90),
      description: truncate(video.description || `Watch ${author}'s video on NOVA.`, 200),
      imageUrl: await this.media.url(video.coverKey ?? video.thumbnailKey),
    };
  }

  async project(id: string): Promise<ShareMetadataDto> {
    if (!UUID_RE.test(id)) return this.generic('project', id);
    const project = await this.prisma.project.findFirst({
      where: { AND: [{ id }, this.visibility.projectVisibleWhere(null)] },
      select: {
        id: true,
        name: true,
        description: true,
        owner: { select: { username: true, profile: { select: { displayName: true } } } },
        images: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], take: 1, select: { key: true } },
      },
    });
    if (!project) return this.generic('project', id);
    const owner = project.owner.profile?.displayName ?? project.owner.username;
    return {
      type: 'project',
      url: this.url('project', project.id),
      deepLink: this.deepLink('project', project.id),
      title: truncate(`${project.name} · ${owner}`, 90),
      description: truncate(project.description || `A project by ${owner} on NOVA.`, 200),
      imageUrl: await this.media.url(project.images[0]?.key),
    };
  }

  private generic(type: ShareKind, ref: string): ShareMetadataDto {
    const short = ref.slice(0, 64);
    const meta: ShareMetadataDto = {
      type,
      url: this.url(type, short),
      deepLink: this.deepLink(type, short),
      title: 'NOVA',
      description: 'Open the NOVA app to discover creators and their work.',
      imageUrl: null,
    };
    this.genericResults.add(meta);
    return meta;
  }

  private url(type: ShareKind, ref: string): string {
    return `${this.config.appPublicUrl.replace(/\/$/, '')}/${PATH[type]}/${encodeURIComponent(ref)}`;
  }

  private deepLink(type: ShareKind, ref: string): string {
    return `${this.config.deepLinkScheme}://${PATH[type]}/${encodeURIComponent(ref)}`;
  }

  /** `/.well-known/assetlinks.json` – empty until the Android app is configured. */
  assetLinks(): unknown[] {
    const { androidAppId, androidSha256CertFingerprints } = this.config.mobile;
    if (!androidAppId || androidSha256CertFingerprints.length === 0) return [];
    return [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: androidAppId,
          sha256_cert_fingerprints: androidSha256CertFingerprints,
        },
      },
    ];
  }

  /** `/.well-known/apple-app-site-association` – no details until the iOS app is configured. */
  appleAppSiteAssociation(): unknown {
    const { iosTeamId, iosBundleId } = this.config.mobile;
    if (!iosTeamId || !iosBundleId) return { applinks: { apps: [], details: [] } };
    const appID = `${iosTeamId}.${iosBundleId}`;
    return {
      applinks: {
        apps: [],
        details: [
          {
            appID,
            appIDs: [appID],
            paths: ['/u/*', '/v/*', '/p/*'],
            components: [{ '/': '/u/*' }, { '/': '/v/*' }, { '/': '/p/*' }],
          },
        ],
      },
    };
  }

  storeUrls(): { android: string | null; ios: string | null } {
    return { android: this.config.mobile.androidStoreUrl, ios: this.config.mobile.iosStoreUrl };
  }
}
