import { Module } from '@nestjs/common';
import { FeaturePortsModule } from '../../common/ports';
import { MediaModule } from '../media/media.module';
import { StoriesController } from './stories.controller';
import { StoriesService } from './stories.service';
import { ExpireStoriesTask } from './tasks/expire-stories.task';

/** 24 h stories (`/stories`, `/users/:id/stories`), behind the `stories.enabled` feature flag. */
@Module({
  imports: [FeaturePortsModule, MediaModule],
  controllers: [StoriesController],
  providers: [StoriesService, ExpireStoriesTask],
  exports: [StoriesService],
})
export class StoriesModule {}
