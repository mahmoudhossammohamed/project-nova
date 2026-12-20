import { overallProgress, type Stage } from './pipeline/types';

export interface ProgressSink {
  (update: { progress: number; stage: Stage }): Promise<void>;
}

/**
 * Turns the pipeline's `(stage, fraction)` events into throttled, monotonic progress callbacks.
 * At most one request is in flight; newer values replace queued ones. `close()` waits for the in-flight
 * request and blocks further sends, so the final result is always delivered after the last progress.
 */
export class ProgressReporter {
  private lastSentAt = 0;
  private lastProgress = -1;
  private lastStage: Stage | null = null;
  private inFlight: Promise<void> | null = null;
  private queued: { progress: number; stage: Stage } | null = null;
  private closed = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly sink: ProgressSink,
    private readonly throttleMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  readonly report = (stage: Stage, fraction: number): void => {
    if (this.closed) return;
    const progress = Math.max(overallProgress(stage, fraction), this.lastProgress, 0);
    const stageChanged = stage !== this.lastStage;
    if (progress === this.lastProgress && !stageChanged) return;
    this.lastProgress = progress;
    this.lastStage = stage;
    this.queued = { progress, stage };
    const wait = this.lastSentAt + this.throttleMs - this.now();
    if (stageChanged || wait <= 0) this.flushQueued();
    else this.schedule(wait);
  };

  private schedule(delayMs: number): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flushQueued();
    }, delayMs);
    this.timer.unref();
  }

  private flushQueued(): void {
    if (this.closed || this.inFlight || !this.queued) return;
    const update = this.queued;
    this.queued = null;
    this.lastSentAt = this.now();
    this.inFlight = this.sink(update)
      .catch(() => undefined)
      .finally(() => {
        this.inFlight = null;
        if (this.queued && !this.closed) {
          const wait = this.lastSentAt + this.throttleMs - this.now();
          if (wait <= 0) this.flushQueued();
          else this.schedule(wait);
        }
      });
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.queued = null;
    await this.inFlight;
  }
}
