import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { MessageType } from '../../../generated/prisma/client';
import { CursorPageQueryDto } from '../../../common/pagination';
import { UserSummaryDto } from '../../../common/presenters';

export const MESSAGE_BODY_MAX = 2000;

export class ConversationParticipantDto extends UserSummaryDto {
  @ApiProperty() isOnline!: boolean;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) lastSeenAt!: string | null;
}

export class MessageMediaDto {
  @ApiProperty({ description: 'Signed URL minted at read time (chat media is private)' })
  url!: string;
  @ApiProperty({ nullable: true, type: String }) thumbnailUrl!: string | null;
  @ApiProperty() mimeType!: string;
  @ApiProperty({ nullable: true, type: Number }) width!: number | null;
  @ApiProperty({ nullable: true, type: Number }) height!: number | null;
  @ApiProperty({ nullable: true, type: Number }) durationMs!: number | null;
}

export class MessageReplyPreviewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) senderId!: string;
  @ApiProperty({ enum: MessageType }) type!: MessageType;
  @ApiProperty({ nullable: true, type: String }) bodyPreview!: string | null;
}

export class MessageViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) conversationId!: string;
  @ApiProperty({ format: 'uuid' }) senderId!: string;
  @ApiProperty({ nullable: true, type: String }) clientMessageId!: string | null;
  @ApiProperty({ enum: MessageType }) type!: MessageType;
  @ApiProperty({ nullable: true, type: String }) body!: string | null;
  @ApiProperty({ type: MessageMediaDto, nullable: true }) media!: MessageMediaDto | null;
  @ApiProperty({
    nullable: true,
    type: 'object',
    additionalProperties: true,
    description: 'VideoView, or `null` when the reader may not see the video (placeholder)',
  })
  sharedVideo!: Record<string, unknown> | null;
  @ApiProperty({
    nullable: true,
    type: 'object',
    additionalProperties: true,
    description: 'ProjectView, or `null` when the reader may not see the project (placeholder)',
  })
  sharedProject!: Record<string, unknown> | null;
  @ApiProperty({ type: UserSummaryDto, nullable: true }) sharedUser!: UserSummaryDto | null;
  @ApiProperty({ type: MessageReplyPreviewDto, nullable: true })
  replyTo!: MessageReplyPreviewDto | null;
  @ApiProperty({ enum: ['SENT', 'DELIVERED', 'READ'] }) status!: 'SENT' | 'DELIVERED' | 'READ';
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) deliveredAt!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) readAt!: string | null;
  @ApiProperty() isDeleted!: boolean;
}

export class ConversationViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: ConversationParticipantDto }) participant!: ConversationParticipantDto;
  @ApiProperty({ type: MessageViewDto, nullable: true }) lastMessage!: MessageViewDto | null;
  @ApiProperty() unreadCount!: number;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class UnreadTotalDto {
  @ApiProperty() count!: number;
}

export class ReadResultDto {
  @ApiProperty({ example: 0 }) unreadCount!: number;
}

export class ListConversationsQueryDto extends CursorPageQueryDto {
  @ApiPropertyOptional({ description: 'Participant name/username or text of a message of mine' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class StartConversationDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() userId!: string;
}

export class SendMessageDto {
  @ApiProperty({ description: 'Client generated idempotency key', maxLength: 64 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  clientMessageId!: string;

  @ApiProperty({ enum: MessageType }) @IsEnum(MessageType) type!: MessageType;

  @ApiPropertyOptional({ maxLength: MESSAGE_BODY_MAX })
  @IsOptional()
  @IsString()
  @MaxLength(MESSAGE_BODY_MAX)
  body?: string;

  @ApiPropertyOptional({ description: 'IMAGE/VIDEO: upload of purpose CHAT_IMAGE / CHAT_VIDEO' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  uploadId?: string;

  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() sharedVideoId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() sharedProjectId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() sharedUserId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() replyToId?: string;
}

export class MarkReadDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Mark messages up to and including this one',
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  upToMessageId?: string | null;
}

export class DeleteMessageQueryDto {
  @ApiPropertyOptional({ enum: ['me', 'everyone'], default: 'me' })
  @IsOptional()
  @IsIn(['me', 'everyone'])
  scope: 'me' | 'everyone' = 'me';
}

export class MessagesQueryDto extends CursorPageQueryDto {}
