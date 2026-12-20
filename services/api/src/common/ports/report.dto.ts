import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { ReportReason } from '../../generated/prisma/client';
import { TrimToNull } from '../validation';

/** Body of every `POST …/report` endpoint (contract §3.3, §3.5). */
export class ReportInputDto {
  @ApiProperty({ enum: ReportReason })
  @IsEnum(ReportReason)
  reason!: ReportReason;

  @ApiPropertyOptional({ maxLength: 1000, nullable: true, type: String })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(1000)
  details?: string | null;
}

export class ReportCreatedDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
}
