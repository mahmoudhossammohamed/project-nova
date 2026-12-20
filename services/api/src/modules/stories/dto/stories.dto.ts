import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { UserSummaryDto } from '../../../common/presenters';
import { TrimToNull } from '../../../common/validation';
import { StoryMediaType, Visibility } from '../../../generated/prisma/client';

export const STORY_CAPTION_MAX = 200;

export class CreateStoryDto {
  @ApiProperty({ format: 'uuid', description: 'Completed upload with purpose `STORY_MEDIA`' })
  @IsUUID()
  uploadId!: string;

  @ApiProperty({ enum: StoryMediaType })
  @IsEnum(StoryMediaType)
  mediaType!: StoryMediaType;

  @ApiPropertyOptional({ maxLength: STORY_CAPTION_MAX, nullable: true, type: String })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(STORY_CAPTION_MAX)
  caption?: string | null;

  @ApiPropertyOptional({ enum: Visibility, default: Visibility.FOLLOWERS })
  @IsOptional()
  @IsIn([Visibility.PUBLIC, Visibility.FOLLOWERS, Visibility.PRIVATE])
  visibility?: Visibility;
}

export class StoryViewerStateDto {
  @ApiProperty() seen!: boolean;
}

export class StoryViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: UserSummaryDto }) author!: UserSummaryDto;
  @ApiProperty({ enum: StoryMediaType }) mediaType!: StoryMediaType;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Signed/CDN URL; `null` while unavailable',
  })
  mediaUrl!: string | null;
  @ApiProperty({ nullable: true, type: String }) thumbnailUrl!: string | null;
  @ApiProperty({ nullable: true, type: Number }) durationMs!: number | null;
  @ApiProperty({ nullable: true, type: String }) caption!: string | null;
  @ApiProperty({ enum: Visibility }) visibility!: Visibility;
  @ApiPropertyOptional({ description: 'Owner only' }) viewsCount?: number;
  @ApiPropertyOptional({
    description: 'Owner only: `PROCESSING` until the worker finished, `FAILED` when it did not',
  })
  processingStatus?: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: StoryViewerStateDto }) viewer!: StoryViewerStateDto;
}

export class StoryGroupDto {
  @ApiProperty({ type: UserSummaryDto }) user!: UserSummaryDto;
  @ApiProperty() hasUnseen!: boolean;
  @ApiProperty({ type: [StoryViewDto] }) stories!: StoryViewDto[];
}

export class StoryViewerDto {
  @ApiProperty({ type: UserSummaryDto }) user!: UserSummaryDto;
  @ApiProperty({ format: 'date-time' }) viewedAt!: string;
}

export class UserIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @Type(() => String)
  @IsUUID()
  id!: string;
}
