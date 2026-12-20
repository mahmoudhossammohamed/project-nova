import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { MediaAssetStatus, MediaPurpose } from '../../../generated/prisma/client';
import { TrimLowercase } from '../../../common/validation';

export class CreateUploadDto {
  @ApiProperty({
    enum: MediaPurpose,
    description: 'What the file is for. `VIDEO_SOURCE` is reserved for `POST /videos`.',
  })
  @IsEnum(MediaPurpose)
  purpose!: MediaPurpose;

  @ApiProperty({ example: 'image/jpeg', description: 'Allow-listed per purpose' })
  @TrimLowercase()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  mimeType!: string;

  @ApiProperty({ minimum: 1, description: 'Exact size of the file in bytes' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sizeBytes!: number;

  @ApiPropertyOptional({ description: 'Original file name (informational only)' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fileName?: string;
}

export class UploadTargetDto {
  @ApiProperty({ format: 'uuid' }) uploadId!: string;
  @ApiProperty({ description: 'Storage key (opaque; reference the upload by `uploadId`)' })
  key!: string;
  @ApiProperty({ enum: ['PUT'] }) method!: 'PUT';
  @ApiProperty({ format: 'uri', description: 'Direct-to-storage URL' }) url!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Headers the PUT request must send (e.g. Content-Type)',
  })
  headers!: Record<string, string>;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
}

export class UploadIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class UploadCompletedDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: MediaAssetStatus }) status!: MediaAssetStatus;
  @ApiProperty() key!: string;
  @ApiProperty() sizeBytes!: number;
}

export class UploadIdBodyDto {
  @ApiProperty({ format: 'uuid', description: 'Completed upload (`POST /uploads/:id/complete`)' })
  @IsUUID()
  uploadId!: string;
}
