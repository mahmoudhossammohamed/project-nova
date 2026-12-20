import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, Matches } from 'class-validator';
import { CursorPageQueryDto } from '../../../common/pagination';

export const CREATOR_RANGES = ['7d', '28d', '90d'] as const;
export type CreatorRange = (typeof CREATOR_RANGES)[number];

export class RangeQueryDto {
  @ApiPropertyOptional({ enum: CREATOR_RANGES, default: '28d' })
  @IsOptional()
  @IsIn(CREATOR_RANGES)
  range?: CreatorRange;
}

export class CreatorVideosQueryDto extends CursorPageQueryDto {
  @ApiPropertyOptional({ enum: ['views', 'likes', 'recent'], default: 'recent' })
  @IsOptional()
  @IsIn(['views', 'likes', 'recent'])
  sort?: 'views' | 'likes' | 'recent';
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class DateRangeQueryDto {
  @ApiPropertyOptional({
    example: '2025-01-01',
    description: 'UTC day, inclusive (default: 29 days before `to`)',
  })
  @IsOptional()
  @Matches(DAY)
  from?: string;
  @ApiPropertyOptional({
    example: '2025-01-30',
    description: 'UTC day, inclusive (default: today)',
  })
  @IsOptional()
  @Matches(DAY)
  to?: string;
}

export class GrowthQueryDto extends DateRangeQueryDto {
  @ApiPropertyOptional({ enum: ['day', 'week'], default: 'day' })
  @IsOptional()
  @IsIn(['day', 'week'])
  interval?: 'day' | 'week';
}
