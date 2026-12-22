import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../../config';
import { SMS_TRANSPORT, type SmsTransport } from './sms.types';

/** Sends text messages through the configured transport. `send()` returns `false` instead of throwing. */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(SMS_TRANSPORT) private readonly transport: SmsTransport | null,
  ) {}

  /** `false` when no SMS provider is configured (phone verification is then switched off). */
  get enabled(): boolean {
    return this.transport !== null && this.config.auth.phone.provider !== null;
  }

  async send(to: string, body: string): Promise<boolean> {
    if (!this.transport) return false;
    try {
      await this.transport.send(to, body);
      return true;
    } catch (error) {
      this.logger.error(
        `SMS delivery failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}
