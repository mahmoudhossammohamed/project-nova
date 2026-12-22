import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AccountType, UserRole, UserStatus } from '../../../generated/prisma/client';

/** `UserSummary.viewer` – how the signed-in viewer relates to the user. */
export class UserViewerRelationDto {
  @ApiProperty() isFollowing!: boolean;
  @ApiProperty() isFollowedBy!: boolean;
  @ApiProperty() isFollowRequested!: boolean;
  @ApiProperty({ description: 'A block exists in either direction' }) isBlocked!: boolean;
  @ApiProperty() isMutual!: boolean;
}

export class UserSummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() username!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ nullable: true, type: String, format: 'uri' }) avatarUrl!: string | null;
  @ApiProperty() isVerified!: boolean;
  @ApiProperty() isPrivate!: boolean;
  @ApiPropertyOptional({
    type: UserViewerRelationDto,
    description: 'Present only for authenticated requests',
  })
  viewer?: UserViewerRelationDto;
}

export class SocialLinkDto {
  @ApiProperty({ example: 'github' }) platform!: string;
  @ApiProperty({ format: 'uri', example: 'https://github.com/nova' }) url!: string;
}

export class ProfileFieldsDto {
  @ApiProperty() displayName!: string;
  @ApiProperty({ nullable: true, type: String }) bio!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uri' }) avatarUrl!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uri' }) coverUrl!: string | null;
  @ApiProperty({ nullable: true, type: String }) location!: string | null;
  @ApiProperty({ nullable: true, type: String }) website!: string | null;
  @ApiProperty({ nullable: true, type: String }) professionalTitle!: string | null;
  @ApiProperty({ type: [SocialLinkDto] }) socialLinks!: SocialLinkDto[];
  @ApiProperty({ type: [String] }) skills!: string[];
  @ApiProperty({ type: [String] }) interests!: string[];
}

export class NotificationChannelPrefsDto {
  @ApiProperty() inApp!: boolean;
  @ApiProperty() push!: boolean;
}

export class SettingsViewDto {
  @ApiProperty({ example: 'en' }) language!: string;
  @ApiProperty({ enum: ['system', 'light', 'dark'] }) theme!: string;
  @ApiProperty({ enum: ['EVERYONE', 'FOLLOWING', 'NOBODY'] }) whoCanMessage!: string;
  @ApiProperty() showActivityStatus!: boolean;
  @ApiProperty() allowDownloads!: boolean;
  @ApiProperty() showLikedVideos!: boolean;
  @ApiProperty() discoverableByEmail!: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'object',
      required: ['inApp', 'push'],
      properties: { inApp: { type: 'boolean' }, push: { type: 'boolean' } },
    },
    description:
      'Per notification group (likes, comments, followers, mentions, messages, projects, system)',
    example: { likes: { inApp: true, push: true } },
  })
  notificationPrefs!: Record<string, NotificationChannelPrefsDto>;
  @ApiProperty() dataSaver!: boolean;
  @ApiProperty() autoplayOnCellular!: boolean;
  @ApiProperty() analyticsOptIn!: boolean;
}

export class MeCountsDto {
  @ApiProperty() followers!: number;
  @ApiProperty() following!: number;
  @ApiProperty() videos!: number;
  @ApiProperty() likesReceived!: number;
}

export class MeViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'email' }) email!: string;
  @ApiProperty() username!: string;
  @ApiProperty({ enum: UserRole }) role!: UserRole;
  @ApiProperty({ enum: UserStatus }) status!: UserStatus;
  @ApiProperty() emailVerified!: boolean;
  @ApiProperty({ description: 'A phone number was verified with a one-time code' })
  phoneVerified!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    example: '+20******67',
    description: 'Masked verified phone number',
  })
  phoneMasked!: string | null;
  @ApiProperty({ description: 'A TOTP second factor is enrolled' }) mfaEnabled!: boolean;
  @ApiProperty({
    enum: AccountType,
    description: 'CREATOR / BUSINESS are granted by an approved verification, never self-assigned',
  })
  accountType!: AccountType;
  @ApiProperty() isPrivate!: boolean;
  @ApiProperty() isVerified!: boolean;
  @ApiProperty({ type: ProfileFieldsDto }) profile!: ProfileFieldsDto;
  @ApiProperty({ type: SettingsViewDto }) settings!: SettingsViewDto;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  deletionScheduledAt!: string | null;
  @ApiProperty({ type: MeCountsDto }) counts!: MeCountsDto;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

/** `ProfileView = UserSummary & ProfileFields & { … }` (contract §2). */
export class ProfileViewDto extends UserSummaryDto {
  @ApiProperty({ nullable: true, type: String }) bio!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uri' }) coverUrl!: string | null;
  @ApiProperty({ nullable: true, type: String }) location!: string | null;
  @ApiProperty({ nullable: true, type: String }) website!: string | null;
  @ApiProperty({ nullable: true, type: String }) professionalTitle!: string | null;
  @ApiProperty({ type: [SocialLinkDto] }) socialLinks!: SocialLinkDto[];
  @ApiProperty({ type: [String] }) skills!: string[];
  @ApiProperty({ type: [String] }) interests!: string[];
  @ApiProperty() followersCount!: number;
  @ApiProperty() followingCount!: number;
  @ApiProperty() videosCount!: number;
  @ApiProperty() likesReceived!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({
    description: 'false for private accounts the viewer does not follow (header info only)',
  })
  canViewContent!: boolean;
  @ApiProperty() mutualFollowersCount!: number;
  @ApiProperty({ type: [UserSummaryDto] }) mutualFollowersPreview!: UserSummaryDto[];
}
