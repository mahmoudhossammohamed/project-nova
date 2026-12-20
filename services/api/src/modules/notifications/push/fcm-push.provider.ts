import { readFile } from 'node:fs/promises';
import { Logger } from '@nestjs/common';
import type { PushMessage, PushProvider, PushResult } from './push.provider';

/** The subset of `firebase-admin`'s `Messaging` this provider uses (lets tests inject a fake). */
export interface FcmMessagingClient {
  sendEachForMulticast(message: {
    tokens: string[];
    notification: { title: string; body: string };
    data?: Record<string, string>;
    android?: { priority: 'high' | 'normal' };
    apns?: { payload: { aps: { sound: string } } };
  }): Promise<{
    successCount: number;
    failureCount: number;
    responses: Array<{ success: boolean; error?: { code?: string } }>;
  }>;
}

export type FcmClientFactory = () => Promise<FcmMessagingClient>;

/** Error codes after which a registration token will never work again. */
export const FCM_INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

const MULTICAST_LIMIT = 500;
const APP_NAME = 'nova-push';

interface FirebaseAppModule {
  initializeApp(options: { credential: unknown }, name: string): unknown;
  cert(serviceAccount: Record<string, unknown>): unknown;
  getApps(): Array<{ name: string }>;
}
interface FirebaseMessagingModule {
  getMessaging(app: unknown): FcmMessagingClient;
}

/**
 * Loads `firebase-admin` lazily (it is an optional dependency) and builds the messaging client from the
 * service account given as inline JSON or as a file path.
 */
export function createFirebaseClientFactory(credentials: {
  json: string | null;
  path: string | null;
}): FcmClientFactory {
  return async () => {
    const raw = credentials.json ?? (await readFile(credentials.path as string, 'utf8'));
    const serviceAccount = JSON.parse(raw) as Record<string, unknown>;
    // Module names live in variables so the optional dependency is neither type-checked nor bundled.
    const appModule = 'firebase-admin/app';
    const messagingModule = 'firebase-admin/messaging';
    const { initializeApp, cert, getApps } = (await import(appModule)) as FirebaseAppModule;
    const { getMessaging } = (await import(messagingModule)) as FirebaseMessagingModule;
    const app =
      getApps().find((a) => a.name === APP_NAME) ??
      initializeApp({ credential: cert(serviceAccount) }, APP_NAME);
    return getMessaging(app);
  };
}

export class FcmPushProvider implements PushProvider {
  readonly name = 'fcm';
  readonly delivers = true;
  private readonly logger = new Logger('FcmPushProvider');
  private client: Promise<FcmMessagingClient> | null = null;

  constructor(private readonly createClient: FcmClientFactory) {}

  async send(tokens: string[], message: PushMessage): Promise<PushResult> {
    const result: PushResult = { successCount: 0, failureCount: 0, invalidTokens: [] };
    if (tokens.length === 0) return result;
    const client = await this.getClient();
    for (let offset = 0; offset < tokens.length; offset += MULTICAST_LIMIT) {
      const batch = tokens.slice(offset, offset + MULTICAST_LIMIT);
      const response = await client.sendEachForMulticast({
        tokens: batch,
        notification: { title: message.title, body: message.body },
        data: message.data,
        android: { priority: 'high' },
        apns: { payload: { aps: { sound: 'default' } } },
      });
      result.successCount += response.successCount;
      result.failureCount += response.failureCount;
      response.responses.forEach((r, index) => {
        if (!r.success && r.error?.code && FCM_INVALID_TOKEN_CODES.has(r.error.code)) {
          result.invalidTokens.push(batch[index] as string);
        } else if (!r.success) {
          this.logger.warn(`FCM delivery failed: ${r.error?.code ?? 'unknown error'}`);
        }
      });
    }
    return result;
  }

  private getClient(): Promise<FcmMessagingClient> {
    if (!this.client) {
      this.client = this.createClient().catch((err: unknown) => {
        this.client = null;
        throw err;
      });
    }
    return this.client;
  }
}
