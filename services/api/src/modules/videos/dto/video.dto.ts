import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ProcessingStatus, ShareChannel, Visibility } from '../../../generated/prisma/client';
import { Trim, TrimToNull } from '../../../common/validation';
import { UploadTargetDto } from '../../media/dto/upload.dto';
import { VideoViewDto } from './video-views.dto';

export const MAX_CAPTION_LENGTH = 300;
export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_HASHTAGS = 20;
const MAX_MS = 6 * 60 * 60 * 1000;

export class VideoIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

/** Fields shared by creation and update. */
class VideoMetadataDto {
  @ApiPropertyOptional({
    maxLength: MAX_CAPTION_LENGTH,
    description: '`#hashtags` in the caption are indexed',
  })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(MAX_CAPTION_LENGTH)
  caption?: string;

  @ApiPropertyOptional({ maxLength: MAX_DESCRIPTION_LENGTH, nullable: true, type: String })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(MAX_DESCRIPTION_LENGTH)
  description?: string | null;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_HASHTAGS,
    description: 'Extra hashtags (with or without `#`); merged with the ones in the caption',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_HASHTAGS * 2)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  hashtags?: string[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @ApiPropertyOptional({ enum: Visibility })
  @IsOptional()
  @IsEnum(Visibility)
  visibility?: Visibility;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowComments?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Completed `VIDEO_COVER` upload used as the cover image',
  })
  @IsOptional()
  @IsUUID()
  coverUploadId?: string;
}

export class CreateVideoDto extends VideoMetadataDto {
  @ApiProperty({ description: 'Original file name (informational)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({ example: 'video/mp4' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  mimeType!: string;

  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sizeBytes!: number;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(100)
  soundTitle?: string | null;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(100)
  soundArtist?: string | null;

  @ApiPropertyOptional({ minimum: 0, description: 'Server-side trim applied by the video worker' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_MS)
  trimStartMs?: number;

  @ApiPropertyOptional({ minimum: 1, description: 'Must be greater than `trimStartMs`' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_MS)
  trimEndMs?: number;

  @ApiPropertyOptional({ minimum: 0, description: 'Frame to use as generated thumbnail' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_MS)
  coverTimeMs?: number;

  @ApiPropertyOptional({ description: 'Publish automatically once processing finished' })
  @IsOptional()
  @IsBoolean()
  publish?: boolean;
}

export class UpdateVideoDto extends VideoMetadataDto {}

export class CreateVideoResponseDto {
  @ApiProperty({ type: VideoViewDto }) video!: VideoViewDto;
  @ApiProperty({ type: UploadTargetDto }) upload!: UploadTargetDto;
}

export class VideoStatusDto {
  @ApiProperty({ enum: ProcessingStatus }) processingStatus!: ProcessingStatus;
  @ApiProperty({ minimum: 0, maximum: 100 }) progress!: number;
  @ApiProperty({ nullable: true, type: String }) error!: string | null;
}

export class VideoViewEventDto {
  @ApiProperty({ minimum: 0, description: 'Milliseconds watched in this session' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_MS)
  watchedMs!: number;

  @ApiProperty()
  @IsBoolean()
  completed!: boolean;
}

export class LikeStateDto {
  @ApiProperty() liked!: boolean;
  @ApiProperty() likesCount!: number;
}

export class SaveStateDto {
  @ApiProperty() saved!: boolean;
  @ApiProperty() savesCount!: number;
}

export class NotInterestedStateDto {
  @ApiProperty() notInterested!: boolean;
}

export class ShareVideoDto {
  @ApiPropertyOptional({ enum: ShareChannel, default: ShareChannel.OTHER })
  @IsOptional()
  @IsEnum(ShareChannel)
  channel: ShareChannel = ShareChannel.OTHER;
}

export class ShareResultDto {
  @ApiProperty() sharesCount!: number;
  @ApiProperty({ format: 'uri' }) shareUrl!: string;
}
