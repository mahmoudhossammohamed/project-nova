import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, OptionalAuth, Public } from '../../common/auth';
import { RequestLocale, type Locale } from '../../common/http/locale';
import { CursorPageQueryDto } from '../../common/pagination';
import { ApiCursorPageResponse, ApiErrorResponse } from '../../common/swagger';
import { CategoryViewDto, VideoViewDto } from '../videos/dto/video-views.dto';
import { CategoriesService } from './categories.service';
import { SlugParamDto } from './dto/categories.dto';

@ApiTags('Categories')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Active categories, localised with `Accept-Language`' })
  @ApiOkResponse({ type: [CategoryViewDto] })
  list(@RequestLocale() locale: Locale): Promise<CategoryViewDto[]> {
    return this.categories.list(locale);
  }

  @OptionalAuth()
  @Get(':slug/videos')
  @ApiOperation({ summary: 'Newest published videos of a category' })
  @ApiCursorPageResponse(VideoViewDto)
  @ApiErrorResponse(404, 'Unknown or inactive category')
  videos(
    @CurrentUser('id') userId: string | undefined,
    @Param() { slug }: SlugParamDto,
    @Query() query: CursorPageQueryDto,
    @RequestLocale() locale: Locale,
  ) {
    return this.categories.videos(userId ?? null, slug, { ...query, locale });
  }
}
