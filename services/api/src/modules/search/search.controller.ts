import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import {
  ApiExtraModels,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { CurrentUser, OptionalAuth, Public } from '../../common/auth';
import { RequestLocale, type Locale } from '../../common/http/locale';
import { ApiErrorResponse } from '../../common/swagger';
import {
  SearchAllResultDto,
  SearchHistoryItemDto,
  SearchQueryDto,
  SearchSuggestionsDto,
  SearchTrendingDto,
  SearchTypedResultDto,
  SuggestionsQueryDto,
  TrendingQueryDto,
} from './dto/search.dto';
import { SearchHistoryService } from './search-history.service';
import { normalizeQuery, SearchService } from './search.service';

@ApiTags('Search')
@Controller('search')
export class SearchController {
  constructor(
    private readonly search: SearchService,
    private readonly history: SearchHistoryService,
  ) {}

  @OptionalAuth()
  @Get()
  @ApiOperation({
    summary: 'Unified search',
    description:
      '`type=all` → `{ users, videos, hashtags, categories, projects }` (top N, no cursor); a specific type → `{ items, nextCursor }`. ' +
      'Only content visible to the caller is returned. Ranking: exact > prefix > word > substring, plus popularity and a verified boost. ' +
      'Authenticated first-page queries are recorded in the history and trending unless `record=false`.',
  })
  @ApiExtraModels(SearchAllResultDto, SearchTypedResultDto)
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(SearchAllResultDto) },
        { $ref: getSchemaPath(SearchTypedResultDto) },
      ],
    },
  })
  async run(
    @CurrentUser('id') userId: string | undefined,
    @Query() query: SearchQueryDto,
    @RequestLocale() locale: Locale,
  ) {
    const q = normalizeQuery(query.q);
    if (!q) return emptyResult(query.type);
    const result = await this.search.search(userId ?? null, query, q, locale);
    if (userId && query.record && !query.cursor) {
      await this.history.record(userId, q).catch(() => undefined);
    }
    return result;
  }

  @OptionalAuth()
  @Get('suggestions')
  @ApiOperation({ summary: 'Autocomplete: queries, users and hashtags starting with `q`' })
  @ApiOkResponse({ type: SearchSuggestionsDto })
  suggestions(@CurrentUser('id') userId: string | undefined, @Query() query: SuggestionsQueryDto) {
    const q = normalizeQuery(query.q);
    if (!q) return { queries: [], users: [], hashtags: [] };
    return this.history.suggestions(userId ?? null, q);
  }

  @Get('history')
  @ApiOperation({ summary: 'My recent searches, newest first' })
  @ApiOkResponse({ type: [SearchHistoryItemDto] })
  list(@CurrentUser('id') userId: string) {
    return this.history.history(userId);
  }

  @Delete('history')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Clear my search history' })
  @ApiNoContentResponse()
  clear(@CurrentUser('id') userId: string) {
    return this.history.clear(userId);
  }

  @Delete('history/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete one search history entry' })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Unknown entry')
  remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.history.remove(userId, id);
  }

  @Public()
  @Get('trending')
  @ApiOperation({ summary: 'Trending searches and hashtags' })
  @ApiOkResponse({ type: SearchTrendingDto })
  trending(@Query() query: TrendingQueryDto) {
    return this.history.trending(query.limit);
  }
}

function emptyResult(type: string) {
  return type === 'all'
    ? { users: [], videos: [], hashtags: [], categories: [], projects: [] }
    : { items: [], nextCursor: null };
}
