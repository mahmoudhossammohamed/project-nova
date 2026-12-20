import { Module } from '@nestjs/common';
import { StoriesModule } from '../stories/stories.module';
import { VideosModule } from '../videos/videos.module';
import { InternalController } from './internal.controller';
import { InternalTokenGuard } from './internal-token.guard';

/** Worker → API callbacks (`/internal/*`), authenticated with `X-Internal-Token`. */
@Module({
  imports: [VideosModule, StoriesModule],
  controllers: [InternalController],
  providers: [InternalTokenGuard],
})
export class InternalModule {}
