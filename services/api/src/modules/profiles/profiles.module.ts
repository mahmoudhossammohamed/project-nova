import { Module } from '@nestjs/common';
import { FeaturePortsModule } from '../../common/ports';
import { ProjectsModule } from '../projects';
import { SocialModule } from '../social';
import { ProfilesController } from './profiles.controller';
import { ProfilesService } from './profiles.service';

@Module({
  imports: [FeaturePortsModule, ProjectsModule, SocialModule],
  controllers: [ProfilesController],
  providers: [ProfilesService],
  exports: [ProfilesService],
})
export class ProfilesModule {}
