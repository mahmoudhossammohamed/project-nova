import { Logger } from '@nestjs/common';
import type { PushMessage, PushProvider, PushResult } from './push.provider';

/** Used when no FCM credentials are configured: logs the push (without its content) and delivers nothing. */
export class NoopPushProvider implements PushProvider {
  readonly name = 'noop';
  readonly delivers = false;
  private readonly logger = new Logger('PushProvider');

  async send(tokens: string[], message: PushMessage): Promise<PushResult> {
    this.logger.debug(
      `Push not delivered (FCM is not configured): ${tokens.length} device(s), data=${JSON.stringify(
        message.data ?? {},
      )}`,
    );
    return { successCount: 0, failureCount: 0, invalidTokens: [] };
  }
}
