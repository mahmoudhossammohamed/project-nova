import { Logger } from '@nestjs/common';
import type { AppConfigService } from '../../config';
import type { SmsTransport } from './sms.types';

/**
 * Twilio Programmable Messaging over its REST API (no SDK dependency). `TWILIO_FROM` is either an E.164
 * sender number or a Messaging Service SID (`MG...`). Provider errors are logged without the message body.
 */
export class TwilioSmsTransport implements SmsTransport {
  readonly name = 'twilio';
  private readonly logger = new Logger('Sms');

  constructor(
    private readonly config: AppConfigService,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(to: string, body: string): Promise<void> {
    const { accountSid, authToken, from } = this.config.auth.phone.twilio;
    if (!accountSid || !authToken || !from) throw new Error('Twilio is not configured');
    const form = new URLSearchParams({ To: to, Body: body });
    form.set(from.startsWith('MG') ? 'MessagingServiceSid' : 'From', from);
    const response = await this.fetchImpl(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form,
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) {
      this.logger.error(`Twilio rejected a message with HTTP ${response.status}`);
      throw new Error(`SMS delivery failed (HTTP ${response.status})`);
    }
  }
}
