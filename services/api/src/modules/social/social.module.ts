import { Module } from '@nestjs/common';
import { FeaturePortsModule } from '../../common/ports';
import { BlocksService } from './blocks.service';
import { FollowService } from './follow.service';
import { SocialListsService } from './social-lists.service';
import {
  FollowRequestsController,
  MeSocialController,
  UsersSocialController,
} from './social.controller';
import { UserAccessService } from './user-access.service';

@Module({
  imports: [FeaturePortsModule],
  controllers: [UsersSocialController, FollowRequestsController, MeSocialController],
  providers: [FollowService, BlocksService, SocialListsService, UserAccessService],
  exports: [FollowService, BlocksService, UserAccessService],
})
export class SocialModule {}
