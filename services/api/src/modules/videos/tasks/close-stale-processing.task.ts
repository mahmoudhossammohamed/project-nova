import { Injectable, Logger } from '@nestjs/common';
import { JOBS } from '@nova/shared-contracts';
import {
  MaintenanceTask,
  type MaintenanceContext,
  type MaintenanceTaskHandler,
} from '../../../common/maintenance';
import { RedisService } from '../../../common/redis';
import { PrismaService } from '../../../database';
import { ProcessingStatus } from '../../../generated/prisma/client';

/** A video stuck in UPLOADED/QUEUED/PROCESSING this long is marked FAILED so the owner can retry. */
export const STALE_PROCESSING_MS = 60 * 60 * 1000;
export const STALE_ERROR = 'Processing timed out';

/**
 * `close-stale-processing`: fails videos whose worker never reported a result (crashed worker, lost job).
 * Drafts that never received their file (`PENDING_UPLOAD`) are left alone. A late `READY` callback still
 * wins: the result handler accepts `FAILED → READY`.
 */
@Injectable()
@MaintenanceTask({ job: JOBS.CLOSE_STALE_PROCESSING })
export class CloseStaleProcessingTask implements MaintenanceTaskHandler {
  private readonly logger = new Logger(CloseStaleProcessingTask.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async run(context: MaintenanceContext): Promise<{ failed: number }> {
    const release = await this.redis.tryLock('maintenance:close-stale-processing', 5 * 60_000);
    if (!release) return { failed: 0 };
    try {
      return { failed: await this.sweep(context.startedAt) };
    } finally {
      await release();
    }
  }

  async sweep(now: Date, olderThanMs = STALE_PROCESSING_MS): Promise<number> {
    const cutoff = new Date(now.getTime() - olderThanMs);
    const result = await this.prisma.video.updateMany({
      where: {
        deletedAt: null,
        processingStatus: {
          in: [ProcessingStatus.UPLOADED, ProcessingStatus.QUEUED, ProcessingStatus.PROCESSING],
        },
        updatedAt: { lt: cutoff },
      },
      data: {
        processingStatus: ProcessingStatus.FAILED,
        processingError: STALE_ERROR,
        processingCompletedAt: now,
        publishRequested: false,
      },
    });
    if (result.count > 0) this.logger.warn(`Closed ${result.count} stale video(s)`);
    return result.count;
  }
}
