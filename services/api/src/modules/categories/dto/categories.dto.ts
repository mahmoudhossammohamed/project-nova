import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class SlugParamDto {
  @ApiProperty({ example: 'music' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  slug!: string;
}

export class TagParamDto {
  @ApiProperty({ example: 'flutter', description: 'With or without `#`, case-insensitive' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  tag!: string;
}

export class TrendingHashtagsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
