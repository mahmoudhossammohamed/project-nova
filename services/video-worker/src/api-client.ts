import {
  INTERNAL_TOKEN_HEADER,
  type StoryProcessingResult,
  type VideoProcessingProgress,
  type VideoProcessingResult,
} from '@nova/shared-contracts';
import type { ApiCallbackConfig } from './config';
import type { Logger } from './logger';

export class ApiCallbackError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ApiCallbackError';
    this.status = status;
  }
}

export type CallbackOutcome = 'accepted' | 'gone';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions extends ApiCallbackConfig {
  logger: Logger;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Worker → API callbacks (`/api/v1/internal/**`). Every request carries the shared `x-internal-token`.
 * Network errors, timeouts, 408/425/429 and 5xx are retried with exponential back-off + jitter;
 * other 4xx responses are final. The result endpoints are idempotent (same payload ⇒ same state), so
 * re-sending after an ambiguous failure is safe; an `Idempotency-Key` header is sent as a hint.
 */
export class ApiClient {
  private readonly fetchImpl: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: ApiClientOptions) {
    this.fetchImpl = options.fetch ?? ((url, init) => fetch(url, init));
    this.sleep = options.sleep ?? defaultSleep;
  }

  /** Best-effort progress update; never retried aggressively and never throws. */
  async postVideoProgress(videoId: string, body: VideoProcessingProgress): Promise<void> {
    try {
      await this.post(
        `/api/v1/internal/videos/${encodeURIComponent(videoId)}/processing-progress`,
        body,
        {
          retries: Math.min(this.options.retries, 1),
        },
      );
    } catch (err) {
      this.options.logger.debug(
        { err: (err as Error).message, videoId },
        'progress callback failed',
      );
    }
  }

  postVideoResult(
    videoId: string,
    result: VideoProcessingResult,
    idempotencyKey?: string,
  ): Promise<CallbackOutcome> {
    return this.post(
      `/api/v1/internal/videos/${encodeURIComponent(videoId)}/processing-result`,
      result,
      {
        idempotencyKey,
      },
    );
  }

  postStoryResult(
    storyId: string,
    result: StoryProcessingResult,
    idempotencyKey?: string,
  ): Promise<CallbackOutcome> {
    return this.post(
      `/api/v1/internal/stories/${encodeURIComponent(storyId)}/processing-result`,
      result,
      {
        idempotencyKey,
      },
    );
  }

  private async post(
    path: string,
    body: unknown,
    opts: { retries?: number; idempotencyKey?: string } = {},
  ): Promise<CallbackOutcome> {
    const retries = opts.retries ?? this.options.retries;
    const url = `${this.options.baseUrl}${path}`;
    const payload = JSON.stringify(body);
    let lastError: ApiCallbackError | undefined;

    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await this.sleep(this.backoff(attempt));
      try {
        const response = await this.fetchImpl(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            [INTERNAL_TOKEN_HEADER]: this.options.token,
            ...(opts.idempotencyKey ? { 'idempotency-key': opts.idempotencyKey } : {}),
          },
          body: payload,
          signal: AbortSignal.timeout(this.options.timeoutMs),
          redirect: 'error',
        });
        // Drain the body so the connection can be reused.
        await response.arrayBuffer().catch(() => undefined);

        if (response.status >= 200 && response.status < 300) return 'accepted';
        if (response.status === 404 || response.status === 410) return 'gone';
        // Already finalised by an earlier (possibly ambiguous) delivery.
        if (response.status === 409) return 'accepted';
        lastError = new ApiCallbackError(
          `API responded ${response.status} for POST ${path}`,
          response.status,
        );
        if (!RETRYABLE_STATUS.has(response.status)) throw lastError;
      } catch (err) {
        if (err instanceof ApiCallbackError && !RETRYABLE_STATUS.has(err.status ?? 0)) throw err;
        lastError =
          err instanceof ApiCallbackError
            ? err
            : new ApiCallbackError(`POST ${path} failed: ${(err as Error).message}`, null, {
                cause: err,
              });
      }
    }
    throw lastError ?? new ApiCallbackError(`POST ${path} failed`, null);
  }

  private backoff(attempt: number): number {
    const exp = this.options.retryBaseDelayMs * 2 ** (attempt - 1);
    return Math.min(exp, 30_000) * (0.75 + Math.random() * 0.5);
  }
}
