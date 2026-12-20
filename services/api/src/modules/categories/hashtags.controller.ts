import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, OptionalAuth, Public } from '../../common/auth';
import { RequestLocale, type Locale } from '../../common/http/locale';
import { CursorPageQueryDto } from '../../common/pagination';
import { ApiCursorPageResponse, ApiErrorResponse } from '../../common/swagger';
import { HashtagViewDto, VideoViewDto } from '../videos/dto/video-views.dto';
import { TagParamDto, TrendingHashtagsQueryDto } from './dto/categories.dto';
import { HashtagsService } from './hashtags.service';

@ApiTags('Categories')
@Controller('hashtags')
export class HashtagsController {
  constructor(private readonly hashtags: HashtagsService) {}

  @Public()
  @Get('trending')
  @ApiOperation({ summary: 'Trending hashtags (most used by videos published in the last 7 days)' })
  @ApiOkResponse({ type: [HashtagViewDto] })
  trending(@Query() query: TrendingHashtagsQueryDto): Promise<HashtagViewDto[]> {
    return this.hashtags.trending(query.limit);
  }

  @Public()
  @Get(':tag')
  @ApiOperation({ summary: 'Hashtag details' })
  @ApiOkResponse({ type: HashtagViewDto })
  @ApiErrorResponse(404, 'Unknown or blocked hashtag')
  get(@Param() { tag }: TagParamDto): Promise<HashtagViewDto> {
    return this.hashtags.get(tag);
  }

  @OptionalAuth()
  @Get(':tag/videos')
  @ApiOperation({ summary: 'Newest published videos with a hashtag' })
  @ApiCursorPageResponse(VideoViewDto)
  @ApiErrorResponse(404, 'Unknown or blocked hashtag')
  videos(
    @CurrentUser('id') userId: string | undefined,
    @Param() { tag }: TagParamDto,
    @Query() query: CursorPageQueryDto,
    @RequestLocale() locale: Locale,
  ) {
    return this.hashtags.videos(userId ?? null, tag, { ...query, locale });
  }
}
