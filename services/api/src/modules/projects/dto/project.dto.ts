import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
} from 'class-validator';
import type { VideoViewModel } from '../../../common/ports';
import { UserSummaryDto } from '../../../common/presenters';
import { Trim, TrimToNull } from '../../../common/validation';
import { Visibility } from '../../../generated/prisma/client';

export const PROJECT_MAX_IMAGES = 10;
export const PROJECT_MAX_VIDEOS = 20;
export const PROJECT_MAX_SKILLS = 20;

export class ProjectImageDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() url!: string;
  @ApiProperty({ nullable: true, type: String }) caption!: string | null;
}

export class ProjectViewerDto {
  @ApiProperty() liked!: boolean;
  @ApiProperty() isOwner!: boolean;
}

export class ProjectViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: UserSummaryDto }) owner!: UserSummaryDto;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ type: [String] }) skills!: string[];
  @ApiProperty({ nullable: true, type: String }) externalUrl!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) completedAt!: string | null;
  @ApiProperty({ enum: Visibility }) visibility!: Visibility;
  @ApiProperty() isFeatured!: boolean;
  @ApiProperty({ type: [ProjectImageDto] }) images!: ProjectImageDto[];
  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description: '`VideoView`s (contract §2) the viewer may see',
  })
  videos!: VideoViewModel[];
  @ApiProperty() likesCount!: number;
  @ApiProperty({ type: ProjectViewerDto }) viewer!: ProjectViewerDto;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class ProjectLikeResultDto {
  @ApiProperty() liked!: boolean;
  @ApiProperty() likesCount!: number;
}

export class CreateProjectDto {
  @ApiProperty({ maxLength: 120 })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ type: [String], maxItems: PROJECT_MAX_SKILLS })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROJECT_MAX_SKILLS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(40, { each: true })
  skills?: string[];

  @ApiPropertyOptional({ nullable: true, maxLength: 500 })
  @IsOptional()
  @TrimToNull()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'externalUrl must be an http(s) URL' },
  )
  @MaxLength(500)
  externalUrl?: string | null;

  @ApiPropertyOptional({ nullable: true, format: 'date-time' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  completedAt?: Date | null;

  @ApiPropertyOptional({ enum: Visibility, default: Visibility.PUBLIC })
  @IsOptional()
  @IsEnum(Visibility)
  visibility?: Visibility;

  @ApiPropertyOptional({ description: 'Shown in the Portfolio tab' })
  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;

  @ApiPropertyOptional({
    type: [String],
    maxItems: PROJECT_MAX_IMAGES,
    description:
      'Completed `PROJECT_IMAGE` uploads (ordered). On PATCH may also contain ids of existing images to keep.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROJECT_MAX_IMAGES)
  @IsUUID('all', { each: true })
  imageUploadIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    maxItems: PROJECT_MAX_VIDEOS,
    description: 'Own, non-deleted videos shown in the project (ordered)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROJECT_MAX_VIDEOS)
  @IsUUID('all', { each: true })
  videoIds?: string[];
}

export class UpdateProjectDto extends PartialType(CreateProjectDto) {}
