import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  AppealStatus,
  CaseResolution,
  CaseStatus,
  ModerationActionType,
  ReportTargetType,
} from '../../../generated/prisma/client';
import { AdminPageQueryDto } from '../../../common/pagination';
import { Trim } from '../../../common/validation';

export class CaseListQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ enum: CaseStatus }) @IsOptional() @IsEnum(CaseStatus) status?: CaseStatus;
  @ApiPropertyOptional({ enum: ReportTargetType })
  @IsOptional()
  @IsEnum(ReportTargetType)
  targetType?: ReportTargetType;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() assigneeId?: string;
  @ApiPropertyOptional({ description: 'Exact priority (0..100)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  priority?: number;
}

/** The API assigns the case to the caller; the body is intentionally empty. */
export class AssignCaseDto {}

export class AddNoteDto {
  @ApiProperty({ maxLength: 2000 })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  body!: string;
}

export class ResolveCaseDto {
  @ApiProperty({ enum: CaseResolution }) @IsEnum(CaseResolution) resolution!: CaseResolution;

  @ApiProperty({
    minLength: 3,
    maxLength: 1000,
    description: 'Shown to the user as the reason where applicable',
  })
  @Trim()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  note!: string;

  @ApiPropertyOptional({
    description: 'Also remove the reported content (not valid for user targets or NO_ACTION)',
  })
  @IsOptional()
  @IsBoolean()
  remove?: boolean;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'USER_SUSPENDED only; required for moderators',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  suspendUntil?: Date;
}

export class ActionListQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ enum: ModerationActionType })
  @IsOptional()
  @IsEnum(ModerationActionType)
  action?: ModerationActionType;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() moderatorId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() targetUserId?: string;
}

export class AppealListQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ enum: AppealStatus })
  @IsOptional()
  @IsEnum(AppealStatus)
  status?: AppealStatus;
}

export class ResolveAppealDto {
  @ApiProperty({ enum: ['UPHELD', 'OVERTURNED'] })
  @IsEnum({ UPHELD: 'UPHELD', OVERTURNED: 'OVERTURNED' })
  status!: 'UPHELD' | 'OVERTURNED';

  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @Trim()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  note!: string;
}

export class CreateAppealDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() actionId!: string;
  @ApiProperty({ minLength: 10, maxLength: 2000 })
  @Trim()
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  message!: string;
}
