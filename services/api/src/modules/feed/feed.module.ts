import { Module } from '@nestjs/common';
import { VideosModule } from '../videos/videos.module';
import { BaselineRankingStrategy } from './baseline-ranking.strategy';
import { FEED_WEIGHTS, loadFeedWeights } from './feed.config';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';
import { RANKING_STRATEGY } from './ranking-strategy';
import { RecomputeTrendingTask } from './tasks/recompute-trending.task';

/** Feeds (`/feed/*`). The ranking is pluggable: bind another provider to `RANKING_STRATEGY`. */
@Module({
  imports: [VideosModule],
  controllers: [FeedController],
  providers: [
    FeedService,
    BaselineRankingStrategy,
    RecomputeTrendingTask,
    { provide: FEED_WEIGHTS, useFactory: () => loadFeedWeights() },
    { provide: RANKING_STRATEGY, useExisting: BaselineRankingStrategy },
  ],
  exports: [FeedService, FEED_WEIGHTS, RANKING_STRATEGY],
})
export class FeedModule {}
