import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, ValidateNested } from 'class-validator';
import { NotificationType } from '../../../generated/prisma/client';
import { NotificationChannelPrefsDto, UserSummaryDto } from '../../../common/presenters';
import { CursorPageQueryDto } from '../../../common/pagination';

export class NotificationViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: NotificationType }) type!: NotificationType;
  @ApiProperty({ type: UserSummaryDto, nullable: true }) actor!: UserSummaryDto | null;
  @ApiProperty({ nullable: true, type: String, example: 'video' }) entityType!: string | null;
  @ApiProperty({ nullable: true, type: String }) entityId!: string | null;
  @ApiProperty({ type: 'object', additionalProperties: true }) data!: Record<string, unknown>;
  @ApiProperty() isRead!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class ListNotificationsQueryDto extends CursorPageQueryDto {
  @ApiPropertyOptional({ description: 'Only unread notifications' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : value,
  )
  @IsBoolean()
  unreadOnly?: boolean;

  @ApiPropertyOptional({ enum: NotificationType })
  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType;
}

export class UnreadCountDto {
  @ApiProperty() count!: number;
}

export class NotificationPreferencesDto {
  @ApiProperty({ type: NotificationChannelPrefsDto }) likes!: NotificationChannelPrefsDto;
  @ApiProperty({ type: NotificationChannelPrefsDto }) comments!: NotificationChannelPrefsDto;
  @ApiProperty({ type: NotificationChannelPrefsDto }) followers!: NotificationChannelPrefsDto;
  @ApiProperty({ type: NotificationChannelPrefsDto }) mentions!: NotificationChannelPrefsDto;
  @ApiProperty({ type: NotificationChannelPrefsDto }) messages!: NotificationChannelPrefsDto;
  @ApiProperty({ type: NotificationChannelPrefsDto }) projects!: NotificationChannelPrefsDto;
  @ApiProperty({ type: NotificationChannelPrefsDto }) system!: NotificationChannelPrefsDto;
}

export class ChannelPrefsPatchDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() inApp?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() push?: boolean;
}

/** Partial update merged per group / channel: `{ "likes": { "push": false } }`. */
export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({ type: ChannelPrefsPatchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelPrefsPatchDto)
  likes?: ChannelPrefsPatchDto;
  @ApiPropertyOptional({ type: ChannelPrefsPatchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelPrefsPatchDto)
  comments?: ChannelPrefsPatchDto;
  @ApiPropertyOptional({ type: ChannelPrefsPatchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelPrefsPatchDto)
  followers?: ChannelPrefsPatchDto;
  @ApiPropertyOptional({ type: ChannelPrefsPatchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelPrefsPatchDto)
  mentions?: ChannelPrefsPatchDto;
  @ApiPropertyOptional({ type: ChannelPrefsPatchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelPrefsPatchDto)
  messages?: ChannelPrefsPatchDto;
  @ApiPropertyOptional({ type: ChannelPrefsPatchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelPrefsPatchDto)
  projects?: ChannelPrefsPatchDto;
  @ApiPropertyOptional({ type: ChannelPrefsPatchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelPrefsPatchDto)
  system?: ChannelPrefsPatchDto;
}
