import { Module } from '@nestjs/common';
import { FeaturePortsModule } from '../../common/ports';
import { MediaModule } from '../media/media.module';
import { ProjectPresenter } from './project.presenter';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

/** Exports `ProjectPresenter` (+ `projectSelect`) for search, messaging, share and profiles. */
@Module({
  imports: [FeaturePortsModule, MediaModule],
  controllers: [ProjectsController],
  providers: [ProjectsService, ProjectPresenter],
  exports: [ProjectsService, ProjectPresenter],
})
export class ProjectsModule {}
