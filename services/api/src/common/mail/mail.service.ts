import { Inject, Injectable, Logger } from '@nestjs/common';
import { JOBS, QUEUES, type SendMailJobData } from '@nova/shared-contracts';
import { AppConfigService } from '../../config';
import { normalizeLocale, type Locale } from '../http/locale';
import { QueuesService } from '../queues/queues.service';
import { renderMail } from './mail.templates';
import {
  MAIL_TRANSPORT,
  type MailTemplate,
  type MailTransport,
  type MailVariables,
} from './mail.types';

/**
 * Transactional e-mail: `send()` enqueues a `send-mail` job (BullMQ `mail` queue), the `MailProcessor`
 * renders the template and delivers it through the configured transport.
 *
 * `send()` never throws – a mail outage must not break registration, password reset or deletion
 * flows (it returns `false` and logs instead). Tokens in `variables` are removed from Redis as soon as
 * the job completes.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly queues: QueuesService,
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
  ) {}

  /**
   * @param locale `en` / `ar` (anything else falls back to `en`).
   * @param variables template variables, see `mail.templates.ts` (`token`, `displayName`, `newEmail`, …).
   */
  async send(
    template: MailTemplate,
    to: string,
    locale: string | null | undefined,
    variables: MailVariables = {},
  ): Promise<boolean> {
    const data: SendMailJobData = {
      to: to.trim().toLowerCase(),
      template,
      locale: normalizeLocale(locale),
      variables,
    };
    try {
      if (!this.config.mail.queueEnabled) {
        await this.deliver(data);
      } else {
        await this.queues.add(QUEUES.MAIL, JOBS.SEND_MAIL, data, {
          removeOnComplete: true,
          removeOnFail: { age: 24 * 3600 },
        });
      }
      return true;
    } catch (error) {
      this.logger.error(
        `Failed to send "${template}" mail: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  /** Renders and delivers one mail (called by the processor; throws so BullMQ can retry). */
  async deliver(data: SendMailJobData): Promise<void> {
    const locale: Locale = normalizeLocale(data.locale);
    const rendered = renderMail(data.template, locale, data.variables, {
      appName: this.config.appName,
      appPublicUrl: this.config.appPublicUrl,
      deepLinkScheme: this.config.deepLinkScheme,
    });
    await this.transport.send({
      from: this.config.mail.from,
      to: data.to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      meta: {
        template: data.template,
        locale,
        variables: data.variables,
        links: rendered.links,
      },
    });
  }
}
