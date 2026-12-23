/**
 * Small, dependency-free resilience primitives used around calls to optional or slow dependencies
 * (ranking, Redis-derived data, external providers). See docs/architecture/RELIABILITY.md.
 */

export class TimeoutError extends Error {
  constructor(
    readonly operation: string,
    readonly timeoutMs: number,
  ) {
    super(`${operation} timed out after ${timeoutMs} ms`);
    this.name = 'TimeoutError';
  }
}

export class CircuitOpenError extends Error {
  constructor(readonly circuit: string) {
    super(`circuit ${circuit} is open`);
    this.name = 'CircuitOpenError';
  }
}

/**
 * Rejects with {@link TimeoutError} when `work` does not settle within `timeoutMs`. The underlying
 * promise is not cancelled (JS cannot); its late result is ignored. `work` receives an `AbortSignal`
 * that fires on timeout so abort-aware work can stop early.
 */
export async function withTimeout<T>(
  operation: string,
  timeoutMs: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(operation, timeoutMs));
    }, timeoutMs);
    timer.unref?.();
  });
  const running = work(controller.signal);
  // a late rejection after the timeout must not become an unhandled rejection
  running.catch(() => undefined);
  try {
    return await Promise.race([running, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface RetryOptions {
  /** Total attempts including the first one (>= 1). */
  attempts: number;
  /** Base delay of the exponential backoff. */
  baseDelayMs: number;
  /** Upper bound of a single delay. */
  maxDelayMs: number;
  /** Return false for errors that must not be retried (validation, 4xx, ...). Default: retry all. */
  retryOn?: (err: unknown) => boolean;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

/** "Full jitter" backoff: uniform in [0, min(max, base * 2^attempt)). */
export function backoffDelay(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random: () => number = Math.random,
): number {
  const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  return Math.floor(random() * ceiling);
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });

/** Runs `work` until it succeeds, a non-retryable error occurs or attempts are exhausted. */
export async function retryWithBackoff<T>(
  work: (attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts));
  const sleep = options.sleep ?? defaultSleep;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await work(attempt);
    } catch (err) {
      lastError = err;
      const retryable = options.retryOn ? options.retryOn(err) : true;
      if (!retryable || attempt === attempts - 1) break;
      await sleep(backoffDelay(attempt, options.baseDelayMs, options.maxDelayMs, options.random));
    }
  }
  throw lastError;
}

export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  /** Consecutive failures that open the circuit. */
  failureThreshold: number;
  /** How long the circuit stays open before one trial call is let through. */
  resetTimeoutMs: number;
  /** Injected for tests. */
  now?: () => number;
  onStateChange?: (state: CircuitState) => void;
}

/**
 * Consecutive-failure circuit breaker. `closed` → (N failures) → `open` (calls fail fast with
 * {@link CircuitOpenError}) → after `resetTimeoutMs` → `half-open` (exactly one trial call; success
 * closes, failure re-opens). State is per process: every API replica learns independently, which is
 * what protects a struggling dependency from a thundering herd.
 */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  private trialInFlight = false;
  private current: CircuitState = 'closed';
  private readonly now: () => number;

  constructor(
    readonly name: string,
    private readonly options: CircuitBreakerOptions,
  ) {
    this.now = options.now ?? Date.now;
  }

  get state(): CircuitState {
    if (this.current === 'open' && this.now() - this.openedAt >= this.options.resetTimeoutMs) {
      return 'half-open';
    }
    return this.current;
  }

  async execute<T>(work: () => Promise<T>): Promise<T> {
    const state = this.state;
    if (state === 'open') throw new CircuitOpenError(this.name);
    const trial = state === 'half-open';
    if (trial) {
      if (this.trialInFlight) throw new CircuitOpenError(this.name);
      this.trialInFlight = true;
      this.transition('half-open');
    }
    try {
      const result = await work();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure();
      throw err;
    } finally {
      if (trial) this.trialInFlight = false;
    }
  }

  private onSuccess(): void {
    this.failures = 0;
    this.transition('closed');
  }

  private onFailure(): void {
    this.failures += 1;
    if (this.current === 'half-open' || this.failures >= this.options.failureThreshold) {
      this.openedAt = this.now();
      this.transition('open');
    }
  }

  private transition(next: CircuitState): void {
    if (this.current === next) return;
    this.current = next;
    this.options.onStateChange?.(next);
  }
}
