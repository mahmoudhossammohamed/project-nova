export interface PushMessage {
  title: string;
  body: string;
  /** FCM data payloads only carry strings. */
  data?: Record<string, string>;
}

export interface PushResult {
  successCount: number;
  failureCount: number;
  /** Registration tokens the provider reported as unregistered/invalid – the caller deletes them. */
  invalidTokens: string[];
}

/** Delivery backend of push notifications (FCM in production, a log-only no-op without credentials). */
export interface PushProvider {
  readonly name: string;
  /** `false` for the no-op provider: nothing is ever delivered to a device. */
  readonly delivers: boolean;
  send(tokens: string[], message: PushMessage): Promise<PushResult>;
}

export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');
