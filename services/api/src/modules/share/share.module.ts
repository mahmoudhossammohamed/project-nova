import { Module } from '@nestjs/common';
import { ShareApiController, SharePagesController } from './share.controller';
import { ShareService } from './share.service';

/** Share metadata (`/share/*`), HTML landing pages (`/u|v|p/…`) and the app-link association files. */
@Module({
  controllers: [ShareApiController, SharePagesController],
  providers: [ShareService],
  exports: [ShareService],
})
export class ShareModule {}
