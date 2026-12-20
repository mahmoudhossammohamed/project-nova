import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsDefined, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { AdminPageQueryDto } from '../../../common/pagination';

export class AuditLogQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() actorId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) action?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) entityType?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;
  @ApiPropertyOptional({ format: 'date-time' }) @IsOptional() @Type(() => Date) @IsDate() to?: Date;
}

export class UpdateSettingDto {
  @ApiProperty({ description: 'Validated per key (boolean, integer range or semver string)' })
  @IsDefined()
  value!: unknown;
}
