import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Body,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ErrorCode } from '@nova/shared-contracts';
import { CurrentUser, OptionalAuth, type AuthUser } from '../../common/auth';
import { ApiException } from '../../common/errors';
import { CursorPageQueryDto } from '../../common/pagination';
import { FeaturePortsService, ReportCreatedDto, ReportInputDto } from '../../common/ports';
import { UserSummaryDto } from '../../common/presenters';
import { ApiCursorPageResponse, ApiErrorResponse } from '../../common/swagger';
import { ReportTargetType } from '../../generated/prisma/client';
import { BlocksService } from './blocks.service';
import { FollowRequestViewDto, FollowStatusDto } from './dto/social.dto';
import { FollowService } from './follow.service';
import { SocialListsService } from './social-lists.service';
import { UserAccessService } from './user-access.service';
import { ThrottlePreset } from '../../common/throttling';

@ApiTags('Social')
@Controller('users/:id')
export class UsersSocialController {
  constructor(
    private readonly follows: FollowService,
    private readonly blocks: BlocksService,
    private readonly lists: SocialListsService,
    private readonly access: UserAccessService,
    private readonly ports: FeaturePortsService,
  ) {}

  @Post('follow')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Follow a user',
    description:
      'Idempotent. Private accounts answer `REQUESTED` and receive a follow request. ' +
      'A block in either direction forbids following.',
  })
  @ApiOkResponse({ type: FollowStatusDto })
  @ApiErrorResponse(400, '`CANNOT_TARGET_SELF`')
  @ApiErrorResponse(403, '`USER_BLOCKED` – the caller blocked the target')
  @ApiErrorResponse(404, 'Unknown, unavailable user or the user blocked the caller')
  follow(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<FollowStatusDto> {
    return this.follows.follow(userId, id);
  }

  @Delete('follow')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Unfollow a user or cancel a pending follow request (idempotent)' })
  @ApiNoContentResponse()
  unfollow(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.follows.unfollow(userId, id);
  }

  @Delete('followers')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove a follower',
    description: '`:id` is the follower that is removed from the caller’s followers (idempotent).',
  })
  @ApiNoContentResponse()
  removeFollower(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.follows.removeFollower(userId, id);
  }

  @OptionalAuth()
  @Get('followers')
  @ApiOperation({
    summary: 'Followers of a user',
    description: 'Private accounts: only the owner and their followers (`403 PRIVATE_ACCOUNT`).',
  })
  @ApiCursorPageResponse(UserSummaryDto)
  @ApiErrorResponse(403, '`PRIVATE_ACCOUNT`')
  @ApiErrorResponse(404, 'Unknown, hidden or blocked user')
  followers(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CursorPageQueryDto,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.lists.followers(id, query, user?.id ?? null);
  }

  @OptionalAuth()
  @Get('following')
  @ApiOperation({
    summary: 'Accounts a user follows',
    description: 'Private accounts: only the owner and their followers (`403 PRIVATE_ACCOUNT`).',
  })
  @ApiCursorPageResponse(UserSummaryDto)
  @ApiErrorResponse(403, '`PRIVATE_ACCOUNT`')
  @ApiErrorResponse(404, 'Unknown, hidden or blocked user')
  following(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CursorPageQueryDto,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.lists.following(id, query, user?.id ?? null);
  }

  @Get('mutual-followers')
  @ApiOperation({ summary: 'People I follow who follow this user' })
  @ApiCursorPageResponse(UserSummaryDto)
  @ApiErrorResponse(404, 'Unknown, hidden or blocked user')
  mutualFollowers(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CursorPageQueryDto,
  ) {
    return this.lists.mutualFollowers(id, query, userId);
  }

  @Post('block')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Block a user (idempotent)',
    description:
      'Removes follows and pending follow requests in both directions and hides both users from each other.',
  })
  @ApiNoContentResponse()
  @ApiErrorResponse(400, '`CANNOT_TARGET_SELF`')
  @ApiErrorResponse(404, 'Unknown user')
  block(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.blocks.block(userId, id);
  }

  @Delete('block')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Unblock a user (idempotent; follows are not restored)' })
  @ApiNoContentResponse()
  unblock(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.blocks.unblock(userId, id);
  }

  @ThrottlePreset('report')
  @Post('report')
  @ApiOperation({ summary: 'Report a user' })
  @ApiCreatedResponse({ type: ReportCreatedDto })
  @ApiErrorResponse(400, '`CANNOT_TARGET_SELF`')
  @ApiErrorResponse(404, 'Unknown, hidden or blocked user')
  @ApiErrorResponse(409, '`ALREADY_REPORTED`')
  async report(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReportInputDto,
  ): Promise<ReportCreatedDto> {
    if (id === userId) {
      throw ApiException.badRequest('You cannot report yourself', ErrorCode.CANNOT_TARGET_SELF);
    }
    await this.access.resolve(userId, id);
    return this.ports.submitReport({
      reporterId: userId,
      targetType: ReportTargetType.USER,
      targetId: id,
      targetUserId: id,
      reason: dto.reason,
      details: dto.details ?? null,
    });
  }
}

@ApiTags('Social')
@Controller('follow-requests')
export class FollowRequestsController {
  constructor(private readonly follows: FollowService) {}

  @Post(':id/accept')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Accept a follow request',
    description: 'Target user only. Creates the follow and updates both counters atomically.',
  })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Unknown request, not addressed to the caller, or no longer pending')
  accept(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.follows.acceptRequest(userId, id);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Reject a follow request (target user only)' })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Unknown request, not addressed to the caller, or no longer pending')
  reject(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.follows.rejectRequest(userId, id);
  }
}

@ApiTags('Me')
@Controller('me')
export class MeSocialController {
  constructor(private readonly lists: SocialListsService) {}

  @Get('blocks')
  @ApiOperation({ summary: 'Users I blocked' })
  @ApiCursorPageResponse(UserSummaryDto)
  blocks(@CurrentUser('id') userId: string, @Query() query: CursorPageQueryDto) {
    return this.lists.blocks(userId, query);
  }

  @Get('follow-requests')
  @ApiOperation({ summary: 'Incoming pending follow requests' })
  @ApiCursorPageResponse(FollowRequestViewDto)
  followRequests(@CurrentUser('id') userId: string, @Query() query: CursorPageQueryDto) {
    return this.lists.incomingRequests(userId, query);
  }
}
