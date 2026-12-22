import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
  MaxLength,
  MinLength,
} from 'class-validator';
import { VerificationStatus } from '../../../generated/prisma/client';
import { AdminPageQueryDto } from '../../../common/pagination';
import { IsEnum } from 'class-validator';
import { Trim, TrimToNull } from '../../../common/validation';

export const VERIFICATION_CATEGORIES = [
  'creator',
  'business',
  'organisation',
  'public_figure',
  'other',
] as const;

export class SubmitVerificationDto {
  @ApiPropertyOptional({ enum: VERIFICATION_CATEGORIES })
  @IsOptional()
  @IsIn(VERIFICATION_CATEGORIES)
  category?: (typeof VERIFICATION_CATEGORIES)[number];

  @ApiProperty({ minLength: 2, maxLength: 120 })
  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName!: string;

  @ApiProperty({ minLength: 10, maxLength: 1000 })
  @Trim()
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  statement!: string;

  @ApiProperty({ type: [String], maxItems: 5, description: 'Public profile links (http/https)' })
  @IsArray()
  @ArrayMaxSize(5)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { each: true })
  @MaxLength(500, { each: true })
  links!: string[];

  @ApiProperty({
    type: [String],
    maxItems: 5,
    description: 'Completed `VERIFICATION_DOCUMENT` uploads (private storage)',
  })
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  documentUploadIds!: string[];
}

export class VerificationListQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ enum: VerificationStatus })
  @IsOptional()
  @IsEnum(VerificationStatus)
  status?: VerificationStatus;
}

export class ApproveVerificationDto {
  @ApiPropertyOptional({ maxLength: 1000, nullable: true, type: String })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class RejectVerificationDto {
  @ApiProperty({ minLength: 3, maxLength: 1000, description: 'Rejection reason shown to the user' })
  @Trim()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  note!: string;
}

export class AppealVerificationDto {
  @ApiProperty({
    minLength: 10,
    maxLength: 1000,
    description: 'Why the decision should be reviewed',
  })
  @Trim()
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  statement!: string;
}
