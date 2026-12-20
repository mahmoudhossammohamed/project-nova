import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ProjectViewDto } from '../../projects';
import { Trim, TrimToNull } from '../../../common/validation';

export const MAX_PORTFOLIO_LINKS = 20;
export const MAX_FEATURED_PROJECTS = 20;

export class PortfolioLinkDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() url!: string;
  @ApiProperty({ nullable: true, type: String }) kind!: string | null;
  @ApiProperty() sortOrder!: number;
}

export class PortfolioViewDto {
  @ApiProperty({ type: [PortfolioLinkDto] }) links!: PortfolioLinkDto[];
  @ApiProperty({
    type: [ProjectViewDto],
    description: `Featured projects (max ${MAX_FEATURED_PROJECTS})`,
  })
  featuredProjects!: ProjectViewDto[];
}

export class CreatePortfolioLinkDto {
  @ApiProperty({ maxLength: 80 })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  title!: string;

  @ApiProperty({ maxLength: 500, description: 'http(s) URL' })
  @Trim()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'url must be an http(s) URL' },
  )
  @MaxLength(500)
  url!: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 30, example: 'github' })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(30)
  kind?: string | null;

  @ApiPropertyOptional({ description: 'Defaults to the end of the list' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

export class UpdatePortfolioLinkDto extends PartialType(CreatePortfolioLinkDto) {}
