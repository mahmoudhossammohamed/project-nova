import { ApiProperty } from '@nestjs/swagger';
import { ProfileFieldsDto, SettingsViewDto } from '../../../common/presenters';

class ExportAccountDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() username!: string;
  @ApiProperty() role!: string;
  @ApiProperty() status!: string;
  @ApiProperty() emailVerified!: boolean;
  @ApiProperty() isPrivate!: boolean;
  @ApiProperty() isVerified!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

class ExportSecurityDto {
  @ApiProperty() phoneVerified!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Masked; the number itself is never exported',
  })
  phoneMasked!: string | null;
  @ApiProperty() mfaEnabled!: boolean;
  @ApiProperty() accountType!: string;
  @ApiProperty({ type: [String], description: 'Linked social sign-in providers' })
  linkedProviders!: string[];
  @ApiProperty({ description: 'Currently signed-in sessions (devices)' }) activeSessions!: number;
}

class ExportCountsDto {
  @ApiProperty() videos!: number;
  @ApiProperty() comments!: number;
  @ApiProperty() videoLikes!: number;
  @ApiProperty() videoSaves!: number;
  @ApiProperty() following!: number;
  @ApiProperty() followers!: number;
  @ApiProperty() blocks!: number;
  @ApiProperty({ description: 'Messages are exported as a count only' }) messagesSent!: number;
  @ApiProperty() projects!: number;
  @ApiProperty() stories!: number;
}

class ExportVideoDto {
  @ApiProperty() id!: string;
  @ApiProperty() caption!: string;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty() visibility!: string;
  @ApiProperty() processingStatus!: string;
  @ApiProperty() moderationStatus!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) publishedAt!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty() viewsCount!: number;
  @ApiProperty() likesCount!: number;
  @ApiProperty() commentsCount!: number;
  @ApiProperty() sharesCount!: number;
  @ApiProperty() savesCount!: number;
}

class ExportCommentDto {
  @ApiProperty() id!: string;
  @ApiProperty() videoId!: string;
  @ApiProperty({ nullable: true, type: String }) parentId!: string | null;
  @ApiProperty() body!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

class ExportLikeDto {
  @ApiProperty() videoId!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

class ExportRelationDto {
  @ApiProperty() id!: string;
  @ApiProperty() username!: string;
  @ApiProperty({ format: 'date-time' }) since!: string;
}

class ExportTruncatedDto {
  @ApiProperty() videos!: boolean;
  @ApiProperty() comments!: boolean;
  @ApiProperty() likedVideos!: boolean;
  @ApiProperty() following!: boolean;
  @ApiProperty() followers!: boolean;
  @ApiProperty() blockedUsers!: boolean;
}

export class DataExportDto {
  @ApiProperty({ format: 'date-time' }) exportedAt!: string;
  @ApiProperty({ example: 1 }) formatVersion!: number;
  @ApiProperty({ type: ExportAccountDto }) account!: ExportAccountDto;
  @ApiProperty({ type: ProfileFieldsDto }) profile!: ProfileFieldsDto;
  @ApiProperty({ type: SettingsViewDto }) settings!: SettingsViewDto;
  @ApiProperty({ type: ExportSecurityDto }) security!: ExportSecurityDto;
  @ApiProperty({ type: ExportCountsDto }) counts!: ExportCountsDto;
  @ApiProperty({ type: [ExportVideoDto], description: 'Newest first, at most 500' })
  videos!: ExportVideoDto[];
  @ApiProperty({ type: [ExportCommentDto], description: 'Newest first, at most 1000' })
  comments!: ExportCommentDto[];
  @ApiProperty({ type: [ExportLikeDto] }) likedVideos!: ExportLikeDto[];
  @ApiProperty({ type: [ExportRelationDto] }) following!: ExportRelationDto[];
  @ApiProperty({ type: [ExportRelationDto] }) followers!: ExportRelationDto[];
  @ApiProperty({ type: [ExportRelationDto] }) blockedUsers!: ExportRelationDto[];
  @ApiProperty({ type: ExportTruncatedDto, description: 'Collections cut at their limit' })
  truncated!: ExportTruncatedDto;
}
