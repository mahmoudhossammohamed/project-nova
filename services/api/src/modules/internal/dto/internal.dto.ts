import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const STAGES = ['download', 'probe', 'thumbnail', 'transcode', 'package', 'upload'] as const;

export class InternalIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class ProcessingProgressDto {
  @ApiProperty({ minimum: 0, maximum: 100 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  progress!: number;

  @ApiProperty({ enum: STAGES })
  @IsIn(STAGES)
  stage!: (typeof STAGES)[number];
}

export class VideoRenditionDto {
  @ApiProperty({ example: '360p' }) @IsString() @MaxLength(30) name!: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) width!: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) height!: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) bitrateKbps!: number;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(300) playlistKey!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) mp4Key?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) sizeBytes!: number;
}

export class ProcessingResultDto {
  @ApiProperty({ enum: ['READY', 'FAILED'] }) @IsIn(['READY', 'FAILED']) status!:
    'READY' | 'FAILED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) error?: string;
  @ApiPropertyOptional({
    description: 'With FAILED: the input is unacceptable (retrying cannot help) → REJECTED',
  })
  @IsOptional()
  @IsBoolean()
  rejected?: boolean;
  @ApiPropertyOptional({ example: 'UNSUPPORTED_CODEC' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  failureReason?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) durationMs?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) width?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) height?: number;
  @ApiPropertyOptional({ description: 'Total size of all produced outputs' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sizeBytes?: number;
  @ApiPropertyOptional({ description: 'MIME type of the source' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  mimeType?: string;
  @ApiPropertyOptional({ example: 'videos/<id>/hls/master.m3u8' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  hlsMasterKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) mp4Key?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) thumbnailKey?: string;
  @ApiPropertyOptional({ type: [VideoRenditionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => VideoRenditionDto)
  renditions?: VideoRenditionDto[];
}

export class StoryResultDto {
  @ApiProperty({ enum: ['READY', 'FAILED'] }) @IsIn(['READY', 'FAILED']) status!:
    'READY' | 'FAILED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) error?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) mediaKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) thumbnailKey?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) durationMs?: number;
}
