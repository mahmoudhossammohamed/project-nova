import type { VideoProcessingProgress } from '@nova/shared-contracts';
import type { StorageProvider } from '@nova/storage';
import type { FfmpegConfig, LimitsConfig } from '../config';
import type { Logger } from '../logger';

export type Stage = VideoProcessingProgress['stage'];

/** Reports progress within a stage as a 0..1 fraction; the reporter maps it onto the overall 0..100 scale. */
export type StageProgress = (stage: Stage, fraction: number) => void;

export interface PipelineDeps {
  storage: StorageProvider;
  ffmpeg: FfmpegConfig;
  limits: LimitsConfig;
  logger: Logger;
  signal?: AbortSignal;
  /** Directory that is exclusively owned by this job (created and removed by the caller). */
  workDir: string;
  onProgress?: StageProgress;
}

/** Share of the overall progress (0..100) covered by each stage. */
export const STAGE_RANGES: Record<Stage, readonly [number, number]> = {
  download: [0, 10],
  probe: [10, 15],
  thumbnail: [15, 20],
  transcode: [20, 85],
  package: [85, 90],
  upload: [90, 99],
};

export function overallProgress(stage: Stage, fraction: number): number {
  const [from, to] = STAGE_RANGES[stage];
  const f = Number.isFinite(fraction) ? Math.min(Math.max(fraction, 0), 1) : 0;
  return Math.round(from + (to - from) * f);
}
