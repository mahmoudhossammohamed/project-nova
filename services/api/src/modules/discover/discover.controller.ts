import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, OptionalAuth } from '../../common/auth';
import { RequestLocale, type Locale } from '../../common/http/locale';
import { CursorPageQueryDto } from '../../common/pagination';
import { UserSummaryDto } from '../../common/presenters';
import { ApiCursorPageResponse } from '../../common/swagger';
import { VideoViewDto } from '../videos/dto/video-views.dto';
import { DiscoverOverviewDto } from './dto/discover.dto';
import { DiscoverService } from './discover.service';

@ApiTags('Feed')
@ApiBearerAuth()
@Controller('discover')
export class DiscoverController {
  constructor(private readonly discover: DiscoverService) {}

  @OptionalAuth()
  @Get('overview')
  @ApiOperation({ summary: 'Categories, trending hashtags, trending videos and popular creators' })
  @ApiOkResponse({ type: DiscoverOverviewDto })
  overview(@CurrentUser('id') userId: string | undefined, @RequestLocale() locale: Locale) {
    return this.discover.overview(userId ?? null, locale);
  }

  @OptionalAuth()
  @Get('trending-videos')
  @ApiOperation({ summary: 'Videos by trending score (see `recompute-trending`)' })
  @ApiCursorPageResponse(VideoViewDto)
  trendingVideos(
    @CurrentUser('id') userId: string | undefined,
    @Query() query: CursorPageQueryDto,
    @RequestLocale() locale: Locale,
  ) {
    return this.discover.trendingVideos(userId ?? null, { ...query, locale });
  }

  @OptionalAuth()
  @Get('popular-creators')
  @ApiOperation({ summary: 'Creators with the most followers' })
  @ApiCursorPageResponse(UserSummaryDto)
  popularCreators(
    @CurrentUser('id') userId: string | undefined,
    @Query() query: CursorPageQueryDto,
  ) {
    return this.discover.popularCreators(userId ?? null, query);
  }

  @Get('suggested-users')
  @ApiOperation({ summary: 'Accounts to follow (friends of followed users first)' })
  @ApiCursorPageResponse(UserSummaryDto)
  suggestedUsers(@CurrentUser('id') userId: string, @Query() query: CursorPageQueryDto) {
    return this.discover.suggestedUsers(userId, query);
  }
}
