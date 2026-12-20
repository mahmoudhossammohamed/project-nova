import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppConfigService } from '../../config';
import type { OutgoingMail } from './mail.types';

export interface OutboxMessage extends OutgoingMail {
  id: string;
  sentAt: Date;
}

export interface OutboxQuery {
  to?: string;
  template?: OutgoingMail['meta']['template'];
}

/**
 * Receives every e-mail sent by the `console` transport. Development: optionally mirrored to
 * `MAIL_OUTBOX_DIR` as JSON files. Tests: read verification / reset tokens with `waitFor`.
 */
@Injectable()
export class MailOutbox {
  private messages: OutboxMessage[] = [];

  constructor(private readonly config: AppConfigService) {}

  async add(mail: OutgoingMail): Promise<OutboxMessage> {
    const message: OutboxMessage = { ...mail, id: randomUUID(), sentAt: new Date() };
    this.messages.push(message);
    if (this.messages.length > 1000) this.messages.shift();
    const dir = this.config.mail.outboxDir;
    if (dir) {
      await mkdir(dir, { recursive: true });
      const safeTo = mail.to.replace(/[^a-z0-9@._-]/gi, '_');
      await writeFile(
        join(dir, `${message.sentAt.getTime()}-${mail.meta.template}-${safeTo}-${message.id}.json`),
        JSON.stringify(message, null, 2),
        'utf8',
      );
    }
    return message;
  }

  all(): readonly OutboxMessage[] {
    return this.messages;
  }

  find(query: OutboxQuery = {}): OutboxMessage[] {
    return this.messages.filter(
      (m) =>
        (query.to === undefined || m.to === query.to.toLowerCase()) &&
        (query.template === undefined || m.meta.template === query.template),
    );
  }

  latest(query: OutboxQuery = {}): OutboxMessage | undefined {
    return this.find(query).at(-1);
  }

  /** Polls until a matching message exists (no fixed sleeps in tests). */
  async waitFor(
    query: OutboxQuery,
    options: { timeoutMs?: number; intervalMs?: number; count?: number } = {},
  ): Promise<OutboxMessage> {
    const { timeoutMs = 5000, intervalMs = 20, count = 1 } = options;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.find(query);
      if (found.length >= count) return found[count - 1] as OutboxMessage;
      if (Date.now() > deadline) {
        throw new Error(`No mail matching ${JSON.stringify(query)} arrived within ${timeoutMs} ms`);
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  clear(): void {
    this.messages = [];
  }
}
