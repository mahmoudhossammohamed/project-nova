import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { RuleAction, RuleType } from '../../../generated/prisma/client';
import { AdminPageQueryDto } from '../../../common/pagination';
import { Trim } from '../../../common/validation';
import { SCREENING_CONTEXTS } from '../moderation.constants';

export class CreateRuleDto {
  @ApiProperty({ minLength: 2, maxLength: 80 })
  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @ApiProperty({ enum: RuleType }) @IsEnum(RuleType) type!: RuleType;

  @ApiProperty({
    maxLength: 300,
    description:
      'KEYWORD: comma-separated words/phrases · LINK_DOMAIN: domain(s), e.g. `bad.example` · REGEX: pattern (≤ 200 chars, ReDoS-checked, case-insensitive)',
  })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  pattern!: string;

  @ApiProperty({ enum: SCREENING_CONTEXTS, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SCREENING_CONTEXTS.length)
  @ArrayUnique()
  @IsIn(SCREENING_CONTEXTS, { each: true })
  appliesTo!: string[];

  @ApiProperty({ enum: RuleAction }) @IsEnum(RuleAction) action!: RuleAction;

  @ApiProperty({ minimum: 1, maximum: 10 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  severity!: number;

  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name?: string;
  @ApiPropertyOptional({ enum: RuleType }) @IsOptional() @IsEnum(RuleType) type?: RuleType;
  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  pattern?: string;
  @ApiPropertyOptional({ enum: SCREENING_CONTEXTS, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(SCREENING_CONTEXTS, { each: true })
  appliesTo?: string[];
  @ApiPropertyOptional({ enum: RuleAction }) @IsOptional() @IsEnum(RuleAction) action?: RuleAction;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  severity?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

const toBool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class RuleListQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ enum: RuleType }) @IsOptional() @IsEnum(RuleType) type?: RuleType;
  @ApiPropertyOptional({ enum: RuleAction }) @IsOptional() @IsEnum(RuleAction) action?: RuleAction;
  @ApiPropertyOptional() @IsOptional() @Transform(toBool) @IsBoolean() isActive?: boolean;
}
