import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { AppConfigService } from '../../config';
import type { MailTransport, OutgoingMail } from './mail.types';

/** Production transport (`MAIL_PROVIDER=smtp`) built on nodemailer with pooled connections. */
@Injectable()
export class SmtpMailTransport implements MailTransport, OnModuleDestroy {
  readonly name = 'smtp';
  private readonly transporter: Transporter;

  constructor(config: AppConfigService) {
    const { host, port, user, password, secure } = config.mail.smtp;
    this.transporter = createTransport({
      host,
      port,
      secure,
      pool: true,
      maxConnections: 3,
      auth: user ? { user, pass: password } : undefined,
    });
  }

  async send(mail: OutgoingMail): Promise<void> {
    await this.transporter.sendMail({
      from: mail.from,
      to: mail.to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    });
  }

  onModuleDestroy(): void {
    this.transporter.close();
  }
}
