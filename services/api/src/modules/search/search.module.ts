import { Module } from '@nestjs/common';
import { FeaturePortsModule } from '../../common/ports';
import { CategoriesModule } from '../categories/categories.module';
import { ProjectsModule } from '../projects/projects.module';
import { SearchHistoryService } from './search-history.service';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { PruneSearchEventsTask } from './tasks/prune-search-events.task';

/** Unified search (`/search`), suggestions, history and trending. */
@Module({
  imports: [FeaturePortsModule, CategoriesModule, ProjectsModule],
  controllers: [SearchController],
  providers: [SearchService, SearchHistoryService, PruneSearchEventsTask],
})
export class SearchModule {}
