import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../../config';
import { ConsoleSmsTransport, SmsOutbox } from './console-sms.transport';
import { SmsService } from './sms.service';
import { SMS_TRANSPORT, type SmsTransport } from './sms.types';
import { TwilioSmsTransport } from './twilio-sms.transport';

@Global()
@Module({
  providers: [
    SmsOutbox,
    {
      provide: SMS_TRANSPORT,
      inject: [AppConfigService, SmsOutbox],
      useFactory: (config: AppConfigService, outbox: SmsOutbox): SmsTransport | null => {
        switch (config.auth.phone.provider) {
          case 'twilio':
            return new TwilioSmsTransport(config);
          case 'console':
            return new ConsoleSmsTransport(outbox);
          default:
            return null;
        }
      },
    },
    SmsService,
  ],
  exports: [SmsService, SmsOutbox],
})
export class SmsModule {}
