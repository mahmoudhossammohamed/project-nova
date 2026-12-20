import { Inject, Injectable, Logger } from '@nestjs/common';
import { JOBS } from '@nova/shared-contracts';
import type { StorageProvider } from '@nova/storage';
import {
  MaintenanceTask,
  type MaintenanceContext,
  type MaintenanceTaskHandler,
} from '../../../common/maintenance';
import { STORAGE_PROVIDER } from '../../../common/media';
import { RedisService } from '../../../common/redis';
import { PrismaService } from '../../../database';
import { MediaAssetStatus, MediaPurpose, type Prisma } from '../../../generated/prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;
/** PENDING uploads (URL expired, never completed) are removed after this long. */
export const PENDING_RETENTION_MS = DAY_MS;
/** Completed but never referenced uploads are removed after this long. */
export const UNCLAIMED_RETENTION_MS = 7 * DAY_MS;
const BATCH = 200;
/** Purposes referenced from places the task cannot cheaply inspect (JSON documents) are never reaped when UPLOADED. */
const KEEP_WHEN_UPLOADED: MediaPurpose[] = [MediaPurpose.VERIFICATION_DOCUMENT];

/**
 * `cleanup-orphan-uploads`: removes abandoned uploads (objects + rows).
 *  - `PENDING` assets whose signed URL expired more than a day ago,
 *  - `REJECTED` / `DELETED` leftovers,
 *  - `UPLOADED` assets nobody claimed for 7 days **and** that no known table references
 *    (defence in depth for modules that forgot to call `MediaAssetsService.claim`).
 * Video sources are owned by the video lifecycle and never touched here.
 */
@Injectable()
@MaintenanceTask({ job: JOBS.CLEANUP_ORPHAN_UPLOADS })
export class CleanupOrphanUploadsTask implements MaintenanceTaskHandler {
  private readonly logger = new Logger(CleanupOrphanUploadsTask.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  async run(context: MaintenanceContext): Promise<{ removed: number }> {
    const release = await this.redis.tryLock('maintenance:cleanup-orphan-uploads', 10 * 60_000);
    if (!release) return { removed: 0 };
    try {
      return { removed: await this.sweep(context.startedAt) };
    } finally {
      await release();
    }
  }

  async sweep(now: Date): Promise<number> {
    const pendingBefore = new Date(now.getTime() - PENDING_RETENTION_MS);
    const unclaimedBefore = new Date(now.getTime() - UNCLAIMED_RETENTION_MS);
    let removed = 0;

    removed += await this.removeBatches({
      purpose: { not: MediaPurpose.VIDEO_SOURCE },
      OR: [
        { status: MediaAssetStatus.PENDING, createdAt: { lt: pendingBefore }, expiresAt: null },
        { status: MediaAssetStatus.PENDING, expiresAt: { lt: pendingBefore } },
        {
          status: { in: [MediaAssetStatus.REJECTED, MediaAssetStatus.DELETED] },
          createdAt: { lt: pendingBefore },
        },
      ],
    });

    for (;;) {
      const candidates = await this.prisma.mediaAsset.findMany({
        where: {
          status: MediaAssetStatus.UPLOADED,
          claimedAt: null,
          purpose: { notIn: [MediaPurpose.VIDEO_SOURCE, ...KEEP_WHEN_UPLOADED] },
          uploadedAt: { lt: unclaimedBefore },
        },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (candidates.length === 0) break;
      const keys = candidates.map((c) => c.key);
      const referenced = await this.referencedKeys(keys);
      const orphans = candidates.filter((c) => !referenced.has(c.key));
      // referenced rows get claimed so the next iteration does not see them again
      const adopted = candidates.filter((c) => referenced.has(c.key));
      if (adopted.length > 0) {
        await this.prisma.mediaAsset.updateMany({
          where: { id: { in: adopted.map((a) => a.id) } },
          data: { claimedAt: now },
        });
      }
      await this.deleteAssets(orphans);
      removed += orphans.length;
    }
    if (removed > 0) this.logger.log(`Removed ${removed} orphan upload(s)`);
    return removed;
  }

  private async removeBatches(where: Prisma.MediaAssetWhereInput): Promise<number> {
    let removed = 0;
    for (;;) {
      const batch = await this.prisma.mediaAsset.findMany({
        where,
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (batch.length === 0) return removed;
      await this.deleteAssets(batch);
      removed += batch.length;
    }
  }

  private async deleteAssets(assets: Array<{ id: string; key: string }>): Promise<void> {
    for (const asset of assets) {
      await this.storage.delete(asset.key).catch((err: unknown) => {
        this.logger.warn(`Could not delete ${asset.key}: ${String(err)}`);
      });
    }
    if (assets.length > 0) {
      await this.prisma.mediaAsset.deleteMany({ where: { id: { in: assets.map((a) => a.id) } } });
    }
  }

  private async referencedKeys(keys: string[]): Promise<Set<string>> {
    const [profiles, videos, stories, messages, images] = await Promise.all([
      this.prisma.profile.findMany({
        where: { OR: [{ avatarKey: { in: keys } }, { coverKey: { in: keys } }] },
        select: { avatarKey: true, coverKey: true },
      }),
      this.prisma.video.findMany({
        where: { OR: [{ sourceKey: { in: keys } }, { coverKey: { in: keys } }] },
        select: { sourceKey: true, coverKey: true },
      }),
      this.prisma.story.findMany({
        where: { OR: [{ mediaKey: { in: keys } }, { thumbnailKey: { in: keys } }] },
        select: { mediaKey: true, thumbnailKey: true },
      }),
      this.prisma.message.findMany({
        where: { mediaKey: { in: keys } },
        select: { mediaKey: true },
      }),
      this.prisma.projectImage.findMany({ where: { key: { in: keys } }, select: { key: true } }),
    ]);
    const found = new Set<string>();
    const add = (value: string | null) => {
      if (value) found.add(value);
    };
    profiles.forEach((p) => (add(p.avatarKey), add(p.coverKey)));
    videos.forEach((v) => (add(v.sourceKey), add(v.coverKey)));
    stories.forEach((s) => (add(s.mediaKey), add(s.thumbnailKey)));
    messages.forEach((m) => add(m.mediaKey));
    images.forEach((i) => add(i.key));
    return found;
  }
}
