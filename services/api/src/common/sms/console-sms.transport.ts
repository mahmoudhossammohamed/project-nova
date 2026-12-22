import { Injectable, Logger } from '@nestjs/common';
import type { SmsMessage, SmsTransport } from './sms.types';

/** Receives every text sent by the `console` transport (development logs, tests read OTP codes from it). */
@Injectable()
export class SmsOutbox {
  private messages: SmsMessage[] = [];

  add(message: SmsMessage): void {
    this.messages.push(message);
    if (this.messages.length > 500) this.messages.shift();
  }

  all(): readonly SmsMessage[] {
    return this.messages;
  }

  latest(to?: string): SmsMessage | undefined {
    return [...this.messages].reverse().find((m) => to === undefined || m.to === to);
  }

  /** The six-digit code of the latest message to `to` (tests). */
  latestCode(to?: string): string | undefined {
    return /\b(\d{6})\b/.exec(this.latest(to)?.body ?? '')?.[1];
  }

  clear(): void {
    this.messages = [];
  }
}

/** Development / test transport. Never used in production (configuration validation refuses it). */
@Injectable()
export class ConsoleSmsTransport implements SmsTransport {
  readonly name = 'console';
  private readonly logger = new Logger('Sms');

  constructor(private readonly outbox: SmsOutbox) {}

  async send(to: string, body: string): Promise<void> {
    this.outbox.add({ to, body, sentAt: new Date() });
    this.logger.log(`[console sms] to=${to} body="${body}"`);
  }
}
