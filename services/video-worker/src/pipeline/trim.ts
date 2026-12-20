import { FailureReason, PermanentProcessingError } from '../errors';

export const MIN_CLIP_SECONDS = 0.5;
/** A trim that keeps at least this fraction of the source is treated as "no trim" (avoids re-cutting for rounding noise). */
const NO_TRIM_COVERAGE = 0.995;

export interface TrimRequest {
  trimStartMs?: number | null;
  trimEndMs?: number | null;
}

export interface ClipRange {
  /** Offset into the source timeline, seconds. */
  startSec: number;
  /** Length of the produced clip, seconds. */
  durationSec: number;
  /** True when a real cut was requested (start > 0 or end < duration). */
  trimmed: boolean;
}

/**
 * Resolves the requested trim against the probed source duration.
 *
 * `trimStartMs` / `trimEndMs` are positions on the SOURCE timeline. Values are clamped into
 * `[0, duration]`; an empty/negative range or a result shorter than {@link MIN_CLIP_SECONDS} is
 * rejected (`INVALID_TRIM`).
 */
export function resolveClipRange(sourceDurationSec: number, request: TrimRequest = {}): ClipRange {
  const { trimStartMs, trimEndMs } = request;
  const hasStart = trimStartMs !== undefined && trimStartMs !== null;
  const hasEnd = trimEndMs !== undefined && trimEndMs !== null;
  if (!hasStart && !hasEnd) return { startSec: 0, durationSec: sourceDurationSec, trimmed: false };

  for (const value of [trimStartMs, trimEndMs]) {
    if (value !== undefined && value !== null && !Number.isFinite(value)) {
      throw new PermanentProcessingError(
        FailureReason.INVALID_TRIM,
        'The trim range is not valid.',
      );
    }
  }

  const startSec = Math.min(Math.max((hasStart ? trimStartMs : 0) / 1000, 0), sourceDurationSec);
  const endSec = Math.min(
    Math.max((hasEnd ? trimEndMs : sourceDurationSec * 1000) / 1000, 0),
    sourceDurationSec,
  );
  const length = endSec - startSec;

  if (length < MIN_CLIP_SECONDS) {
    throw new PermanentProcessingError(
      FailureReason.INVALID_TRIM,
      `The selected range is too short (minimum ${MIN_CLIP_SECONDS} seconds) or outside the video.`,
    );
  }
  if (length / sourceDurationSec >= NO_TRIM_COVERAGE) {
    return { startSec: 0, durationSec: sourceDurationSec, trimmed: false };
  }
  return { startSec, durationSec: length, trimmed: true };
}

/**
 * Cover time on the source timeline (ms) → offset inside the clip (seconds).
 * Falls back to 10 % into the clip when absent; otherwise clamped into the clip.
 */
export function resolveCoverOffset(clip: ClipRange, coverTimeMs?: number | null): number {
  const safeEnd = Math.max(clip.durationSec - 0.1, 0);
  if (coverTimeMs === undefined || coverTimeMs === null || !Number.isFinite(coverTimeMs)) {
    return Math.min(clip.durationSec * 0.1, safeEnd);
  }
  const offset = coverTimeMs / 1000 - clip.startSec;
  return Math.min(Math.max(offset, 0), safeEnd);
}
