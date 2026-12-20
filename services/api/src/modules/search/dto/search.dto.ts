import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CursorPageQueryDto } from '../../../common/pagination';
import { UserSummaryDto } from '../../../common/presenters';
import { ProjectViewDto } from '../../projects/dto/project.dto';
import { CategoryViewDto, HashtagViewDto, VideoViewDto } from '../../videos/dto/video-views.dto';

export const SEARCH_TYPES = [
  'all',
  'users',
  'videos',
  'hashtags',
  'categories',
  'projects',
] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];
export const SEARCH_SORTS = ['relevance', 'recent', 'popular'] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value;

export class SearchQueryDto extends CursorPageQueryDto {
  @ApiProperty({ maxLength: 100, description: 'Search text (a leading `#` or `@` is ignored)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  q!: string;

  @ApiPropertyOptional({ enum: SEARCH_TYPES, default: 'all' })
  @IsOptional()
  @IsIn(SEARCH_TYPES)
  type: SearchType = 'all';

  @ApiPropertyOptional({ enum: SEARCH_SORTS, default: 'relevance' })
  @IsOptional()
  @IsEnum(SEARCH_SORTS)
  sort: SearchSort = 'relevance';

  @ApiPropertyOptional({ format: 'uuid', description: 'Videos only' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ maxLength: 60, description: 'Users and projects: required skill' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  skill?: string;

  @ApiPropertyOptional({ description: 'Users, videos and projects: verified accounts only' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  verifiedOnly?: boolean;

  @ApiPropertyOptional({
    default: true,
    description: 'Record the query in the history / trending (authenticated, first page only)',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  record: boolean = true;
}

export class SearchAllResultDto {
  @ApiProperty({ type: [UserSummaryDto] }) users!: UserSummaryDto[];
  @ApiProperty({ type: [VideoViewDto] }) videos!: VideoViewDto[];
  @ApiProperty({ type: [HashtagViewDto] }) hashtags!: HashtagViewDto[];
  @ApiProperty({ type: [CategoryViewDto] }) categories!: CategoryViewDto[];
  @ApiProperty({ type: [ProjectViewDto] }) projects!: ProjectViewDto[];
}

export class SearchTypedResultDto {
  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description: 'UserSummary | VideoView | HashtagView | CategoryView | ProjectView per `type`',
  })
  items!: unknown[];
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
}

export class SuggestionsQueryDto {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  q!: string;
}

export class SearchSuggestionsDto {
  @ApiProperty({ type: [String] }) queries!: string[];
  @ApiProperty({ type: [UserSummaryDto] }) users!: UserSummaryDto[];
  @ApiProperty({ type: [HashtagViewDto] }) hashtags!: HashtagViewDto[];
}

export class SearchHistoryItemDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() query!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class TrendingQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 20, default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit: number = 10;
}

export class TrendingQueryItemDto {
  @ApiProperty() query!: string;
  @ApiProperty() count!: number;
}

export class SearchTrendingDto {
  @ApiProperty({ type: [TrendingQueryItemDto] }) queries!: TrendingQueryItemDto[];
  @ApiProperty({ type: [HashtagViewDto] }) hashtags!: HashtagViewDto[];
}
