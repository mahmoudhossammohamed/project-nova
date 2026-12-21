import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequirePermissions } from '../../common/auth';
import { AdminAnalyticsService } from './admin-analytics.service';
import { CreatorAnalyticsService } from './creator-analytics.service';
import {
  CreatorVideosQueryDto,
  DateRangeQueryDto,
  GrowthQueryDto,
  RangeQueryDto,
} from './dto/analytics.dto';

@ApiTags('analytics')
@ApiBearerAuth()
@Controller('analytics')
export class CreatorAnalyticsController {
  constructor(private readonly creator: CreatorAnalyticsService) {}

  @Get('me/overview')
  @ApiOperation({ summary: 'My totals and daily series over the range' })
  overview(@CurrentUser('id') userId: string, @Query() query: RangeQueryDto) {
    return this.creator.overview(userId, query.range);
  }

  @Get('me/videos')
  @ApiOperation({ summary: 'Stats of my published videos (cursor-paged)' })
  videos(@CurrentUser('id') userId: string, @Query() query: CreatorVideosQueryDto) {
    return this.creator.videos(userId, query);
  }

  @Get('videos/:id')
  @ApiOperation({ summary: 'Time series of one of my videos' })
  video(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: RangeQueryDto,
  ) {
    return this.creator.videoDetail(userId, id, query.range);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminAnalyticsController {
  constructor(private readonly analytics: AdminAnalyticsService) {}

  @Get('dashboard/overview')
  @RequirePermissions('analytics:read')
  @ApiOperation({ summary: 'Dashboard headline numbers' })
  overview() {
    return this.analytics.overview();
  }

  @Get('analytics/growth')
  @RequirePermissions('analytics:read')
  @ApiOperation({ summary: 'New users/videos, active users, views per day or week' })
  growth(@Query() query: GrowthQueryDto) {
    return this.analytics.growth(query);
  }

  @Get('analytics/content')
  @RequirePermissions('analytics:read')
  @ApiOperation({ summary: 'Engagement series, top videos and categories' })
  content(@Query() query: DateRangeQueryDto) {
    return this.analytics.content(query);
  }

  @Get('analytics/retention')
  @RequirePermissions('analytics:read')
  @ApiOperation({ summary: 'Signup cohorts with D1/D7/D30 retention (fractions)' })
  retention() {
    return this.analytics.retention();
  }

  @Get('analytics/moderation')
  @RequirePermissions('analytics:read')
  @ApiOperation({ summary: 'Moderation workload and outcomes' })
  moderation() {
    return this.analytics.moderation();
  }

  @Get('analytics/storage')
  @RequirePermissions('analytics:read')
  @ApiOperation({ summary: 'Stored bytes by purpose (+ processed video bytes)' })
  storage() {
    return this.analytics.storage();
  }

  @Get('analytics/processing')
  @RequirePermissions('analytics:read')
  @ApiOperation({ summary: 'Video processing statistics and recent failures' })
  processing() {
    return this.analytics.processing();
  }

  @Get('analytics/playback')
  @RequirePermissions('analytics:read')
  @ApiOperation({
    summary: 'Client playback quality (startup time, failure, completion and skip rates)',
  })
  playback(@Query() query: DateRangeQueryDto) {
    return this.analytics.playback(query);
  }
}
