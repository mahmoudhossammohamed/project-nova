import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { CurrentUser, OptionalAuth } from '../../common/auth';
import { RequestLocale, type Locale } from '../../common/http/locale';
import { CursorPageQueryDto } from '../../common/pagination';
import { ApiCursorPageResponse } from '../../common/swagger';
import { VideoViewDto } from '../videos/dto/video-views.dto';
import { FeedService } from './feed.service';

class LatestFeedQueryDto extends CursorPageQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Only videos of this category' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

@ApiTags('Feed')
@ApiBearerAuth()
@Controller('feed')
export class FeedController {
  constructor(private readonly feed: FeedService) {}

  @OptionalAuth()
  @Get('for-you')
  @ApiOperation({
    summary: 'Personalised feed (baseline heuristic ranking)',
    description:
      'Ranked with a transparent heuristic, not machine learning – see docs/architecture/FEED_RANKING.md. ' +
      'The first page snapshots the ranking; `nextCursor` pages through that snapshot without repeats (15 min). ' +
      'Anonymous callers get trending + fresh videos.',
  })
  @ApiCursorPageResponse(VideoViewDto)
  forYou(
    @CurrentUser('id') userId: string | undefined,
    @Query() query: CursorPageQueryDto,
    @RequestLocale() locale: Locale,
  ) {
    return this.feed.forYou(userId ?? null, { ...query, locale });
  }

  @Get('following')
  @ApiOperation({ summary: 'Newest videos from followed creators' })
  @ApiCursorPageResponse(VideoViewDto)
  following(
    @CurrentUser('id') userId: string,
    @Query() query: CursorPageQueryDto,
    @RequestLocale() locale: Locale,
  ) {
    return this.feed.following(userId, { ...query, locale });
  }

  @OptionalAuth()
  @Get('latest')
  @ApiOperation({ summary: 'Newest published videos, optionally of one category' })
  @ApiCursorPageResponse(VideoViewDto)
  latest(
    @CurrentUser('id') userId: string | undefined,
    @Query() query: LatestFeedQueryDto,
    @RequestLocale() locale: Locale,
  ) {
    return this.feed.latest(userId ?? null, { ...query, locale });
  }
}
