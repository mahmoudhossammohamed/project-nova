import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../../config';
import { ConsoleMailTransport } from './console-mail.transport';
import { MailOutbox } from './mail-outbox.service';
import { MailProcessor } from './mail.processor';
import { MailService } from './mail.service';
import { MAIL_TRANSPORT } from './mail.types';
import { SmtpMailTransport } from './smtp-mail.transport';

@Global()
@Module({
  providers: [
    MailOutbox,
    {
      provide: MAIL_TRANSPORT,
      inject: [AppConfigService, MailOutbox],
      useFactory: (config: AppConfigService, outbox: MailOutbox) =>
        config.mail.provider === 'smtp'
          ? new SmtpMailTransport(config)
          : new ConsoleMailTransport(outbox),
    },
    MailService,
    MailProcessor,
  ],
  exports: [MailService, MailOutbox],
})
export class MailModule {}
