import { Module } from '@nestjs/common';
import { VIDEO_VIEWS_PORT } from '../../common/ports';
import { MediaModule } from '../media/media.module';
import { AffinityService } from './affinity.service';
import { CloseStaleProcessingTask } from './tasks/close-stale-processing.task';
import { VideoEventsService } from './video-events.service';
import { VideoHashtagsService } from './video-hashtags.service';
import { VideoListingService } from './video-listing.service';
import { VideoInteractionsService } from './video-interactions.service';
import { VideoPublishedNotifier } from './video-published.notifier';
import { VideoProcessingService } from './video-processing.service';
import { VideoPresenter } from './video.presenter';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

/**
 * Videos: lifecycle (`/videos`), interactions, the shared `VideoPresenter` (also bound to
 * `VIDEO_VIEWS_PORT`) and the worker-callback logic used by the `internal` module.
 */
@Module({
  imports: [MediaModule],
  controllers: [VideosController],
  providers: [
    VideosService,
    VideoInteractionsService,
    VideoProcessingService,
    VideoPresenter,
    VideoListingService,
    VideoHashtagsService,
    VideoEventsService,
    VideoPublishedNotifier,
    AffinityService,
    CloseStaleProcessingTask,
    { provide: VIDEO_VIEWS_PORT, useExisting: VideoPresenter },
  ],
  exports: [
    VideoPresenter,
    VideoListingService,
    VideoEventsService,
    VideoProcessingService,
    AffinityService,
    VideoInteractionsService,
    VideoHashtagsService,
    VIDEO_VIEWS_PORT,
  ],
})
export class VideosModule {}
