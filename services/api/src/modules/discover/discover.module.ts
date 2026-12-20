import { Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/categories.module';
import { VideosModule } from '../videos/videos.module';
import { DiscoverController } from './discover.controller';
import { DiscoverService } from './discover.service';

/** Discovery surfaces (`/discover/*`). */
@Module({
  imports: [VideosModule, CategoriesModule],
  controllers: [DiscoverController],
  providers: [DiscoverService],
})
export class DiscoverModule {}
