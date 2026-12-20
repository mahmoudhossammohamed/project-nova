import { Module } from '@nestjs/common';
import { LocalStorageController } from './local-storage.controller';
import { MediaAssetsService } from './media-assets.service';
import { ProfileMediaController } from './profile-media.controller';
import { ProfileMediaService } from './profile-media.service';
import { CleanupOrphanUploadsTask } from './tasks/cleanup-orphan-uploads.task';
import { UploadsController } from './uploads.controller';

/**
 * Uploads (`/uploads`), avatar/cover (`/me/avatar|cover`) and the local storage adapter routes.
 * Other modules import this module and inject `MediaAssetsService` (`claim` / `release`).
 */
@Module({
  controllers: [UploadsController, ProfileMediaController, LocalStorageController],
  providers: [MediaAssetsService, ProfileMediaService, CleanupOrphanUploadsTask],
  exports: [MediaAssetsService],
})
export class MediaModule {}
