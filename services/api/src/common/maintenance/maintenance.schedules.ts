import { JOBS } from '@nova/shared-contracts';
import type { MaintenanceJobName } from './maintenance.types';

const MINUTE = 60_000;

export interface MaintenanceSchedule {
  /** Fixed interval in milliseconds. */
  every?: number;
  /** Cron pattern (evaluated in UTC). */
  pattern?: string;
}

/** Repeatable jobs registered on the `maintenance` queue at boot (idempotent upsert by job name). */
export const MAINTENANCE_SCHEDULES: Record<MaintenanceJobName, MaintenanceSchedule | null> = {
  [JOBS.DELETE_EXPIRED_ACCOUNTS]: { every: 30 * MINUTE },
  [JOBS.EXPIRE_STORIES]: { every: 5 * MINUTE },
  [JOBS.RECOMPUTE_TRENDING]: { every: 15 * MINUTE },
  [JOBS.PRUNE_SEARCH_EVENTS]: { pattern: '30 3 * * *' },
  [JOBS.CLEANUP_ORPHAN_UPLOADS]: { pattern: '0 4 * * *' },
  [JOBS.CLOSE_STALE_PROCESSING]: { every: 10 * MINUTE },
  [JOBS.PRUNE_ANALYTICS_EVENTS]: { pattern: '45 3 * * *' },
  // not repeatable: queued on demand by their producers
  [JOBS.PROCESS_VIDEO]: null,
  [JOBS.PROCESS_STORY]: null,
  [JOBS.SEND_MAIL]: null,
  [JOBS.SEND_PUSH]: null,
  [JOBS.INGEST_ANALYTICS_EVENTS]: null,
};
