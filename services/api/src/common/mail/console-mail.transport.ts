import { Injectable, Logger } from '@nestjs/common';
import { MailOutbox } from './mail-outbox.service';
import type { MailTransport, OutgoingMail } from './mail.types';

/** Development / test transport: logs a one-line summary and stores the mail in the `MailOutbox`. */
@Injectable()
export class ConsoleMailTransport implements MailTransport {
  readonly name = 'console';
  private readonly logger = new Logger('Mail');

  constructor(private readonly outbox: MailOutbox) {}

  async send(mail: OutgoingMail): Promise<void> {
    await this.outbox.add(mail);
    this.logger.log(
      `[console mail] template=${mail.meta.template} to=${mail.to} subject="${mail.subject}" links=${mail.meta.links.join(' ')}`,
    );
  }
}
