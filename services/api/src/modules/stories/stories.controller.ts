import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, RequireFeature } from '../../common/auth';
import { CursorPageQueryDto } from '../../common/pagination';
import { ReportCreatedDto, ReportInputDto } from '../../common/ports/report.dto';
import { ApiCursorPageResponse, ApiErrorResponse } from '../../common/swagger';
import { APP_SETTING_KEYS } from '@nova/shared-contracts';
import { CreateStoryDto, StoryGroupDto, StoryViewDto, StoryViewerDto } from './dto/stories.dto';
import { StoriesService } from './stories.service';
import { ThrottlePreset } from '../../common/throttling';

@ApiTags('Stories')
@RequireFeature(APP_SETTING_KEYS.STORIES_ENABLED)
@ApiErrorResponse(404, 'FEATURE_DISABLED while `stories.enabled` is off')
@Controller()
export class StoriesController {
  constructor(private readonly stories: StoriesService) {}

  @Get('stories/feed')
  @ApiOperation({ summary: 'Story groups of me and the people I follow (unseen first)' })
  @ApiOkResponse({ type: [StoryGroupDto] })
  feed(@CurrentUser('id') userId: string) {
    return this.stories.feed(userId);
  }

  @Post('stories')
  @ApiOperation({
    summary: 'Publish a story (expires after 24 h)',
    description:
      'Claims a completed `STORY_MEDIA` upload and enqueues `process-story`; the story becomes visible to others once processing is `READY`.',
  })
  @ApiCreatedResponse({ type: StoryViewDto })
  @ApiErrorResponse(409, 'UPLOAD_NOT_COMPLETE')
  create(@CurrentUser('id') userId: string, @Body() dto: CreateStoryDto) {
    return this.stories.create(userId, dto);
  }

  @Get('users/:id/stories')
  @ApiOperation({ summary: 'Active stories of a user that I may see (oldest first)' })
  @ApiOkResponse({ type: [StoryViewDto] })
  forUser(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.stories.forUser(userId, id);
  }

  @Post('stories/:id/view')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Mark a story as seen (idempotent)' })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Unknown, expired or invisible story')
  view(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.stories.markViewed(userId, id);
  }

  @Get('stories/:id/viewers')
  @ApiOperation({ summary: 'Who viewed my story (owner only)' })
  @ApiCursorPageResponse(StoryViewerDto)
  @ApiErrorResponse(404, 'Not my story')
  viewers(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CursorPageQueryDto,
  ) {
    return this.stories.viewers(userId, id, query);
  }

  @Delete('stories/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete my story' })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Not my story')
  remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.stories.remove(userId, id);
  }

  @ThrottlePreset('report')
  @Post('stories/:id/report')
  @ApiOperation({ summary: 'Report a story' })
  @ApiCreatedResponse({ type: ReportCreatedDto })
  @ApiErrorResponse(409, 'ALREADY_REPORTED')
  report(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReportInputDto,
  ): Promise<ReportCreatedDto> {
    return this.stories.report(userId, id, dto);
  }
}
