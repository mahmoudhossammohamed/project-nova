import { Module } from '@nestjs/common';
import { VideosModule } from '../videos/videos.module';
import { CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';
import { HashtagsController } from './hashtags.controller';
import { HashtagsService } from './hashtags.service';

/** Categories and hashtags: browsing lists (`/categories`, `/hashtags`). */
@Module({
  imports: [VideosModule],
  controllers: [CategoriesController, HashtagsController],
  providers: [CategoriesService, HashtagsService],
  exports: [CategoriesService, HashtagsService],
})
export class CategoriesModule {}
