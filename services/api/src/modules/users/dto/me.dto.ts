import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { SUPPORTED_LOCALES } from '../../../common/http/locale';
import { IsValidUsername, Trim, TrimLowercase, TrimToNull } from '../../../common/validation';
import { IsNotificationPrefs } from './notification-prefs.validator';

export const THEMES = ['system', 'light', 'dark'] as const;
export const WHO_CAN_MESSAGE = ['EVERYONE', 'FOLLOWING', 'NOBODY'] as const;
export const DEVICE_PLATFORMS = ['ANDROID', 'IOS', 'WEB'] as const;

export const PROFILE_LIMITS = {
  displayName: 50,
  bio: 300,
  location: 100,
  website: 300,
  professionalTitle: 100,
  socialLinks: 10,
  platform: 30,
  url: 300,
  tags: 30,
  tag: 40,
} as const;

const HTTPS_ONLY = {
  protocols: ['https'],
  require_protocol: true,
  require_tld: true,
  require_valid_protocol: true,
};

export class SocialLinkInputDto {
  @ApiProperty({ example: 'github', maxLength: PROFILE_LIMITS.platform })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(PROFILE_LIMITS.platform)
  @Matches(/^[\p{L}\p{N} ._-]+$/u, { message: 'platform contains invalid characters' })
  platform!: string;

  @ApiProperty({ example: 'https://github.com/ada', description: 'https URLs only' })
  @Trim()
  @IsUrl(HTTPS_ONLY, { message: 'url must be a valid https URL' })
  @MaxLength(PROFILE_LIMITS.url)
  url!: string;
}

/** All fields optional; `null` (or an empty string) clears a nullable field. */
export class UpdateProfileDto {
  @ApiPropertyOptional({ maxLength: PROFILE_LIMITS.displayName })
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(PROFILE_LIMITS.displayName)
  displayName?: string;

  @ApiPropertyOptional({ maxLength: PROFILE_LIMITS.bio, nullable: true, type: String })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(PROFILE_LIMITS.bio)
  bio?: string | null;

  @ApiPropertyOptional({ maxLength: PROFILE_LIMITS.location, nullable: true, type: String })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(PROFILE_LIMITS.location)
  location?: string | null;

  @ApiPropertyOptional({
    example: 'https://ada.dev',
    nullable: true,
    type: String,
    description: 'https only',
  })
  @IsOptional()
  @TrimToNull()
  @IsUrl(HTTPS_ONLY, { message: 'website must be a valid https URL' })
  @MaxLength(PROFILE_LIMITS.website)
  website?: string | null;

  @ApiPropertyOptional({
    maxLength: PROFILE_LIMITS.professionalTitle,
    nullable: true,
    type: String,
  })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(PROFILE_LIMITS.professionalTitle)
  professionalTitle?: string | null;

  @ApiPropertyOptional({ type: [SocialLinkInputDto], maxItems: PROFILE_LIMITS.socialLinks })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROFILE_LIMITS.socialLinks)
  @ValidateNested({ each: true })
  @Type(() => SocialLinkInputDto)
  socialLinks?: SocialLinkInputDto[];

  @ApiPropertyOptional({ type: [String], maxItems: PROFILE_LIMITS.tags })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROFILE_LIMITS.tags)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(PROFILE_LIMITS.tag, { each: true })
  skills?: string[];

  @ApiPropertyOptional({ type: [String], maxItems: PROFILE_LIMITS.tags })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROFILE_LIMITS.tags)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(PROFILE_LIMITS.tag, { each: true })
  interests?: string[];
}

export class UpdateUsernameDto {
  @ApiProperty({ example: 'ada.lovelace' })
  @TrimLowercase()
  @IsString()
  @IsValidUsername()
  username!: string;
}

export class UpdatePrivacyDto {
  @ApiProperty({
    description:
      'Private accounts approve every follower. Switching to public accepts pending requests.',
  })
  @IsBoolean()
  isPrivate!: boolean;
}

export class UpdateSettingsDto {
  @ApiPropertyOptional({ enum: SUPPORTED_LOCALES })
  @IsOptional()
  @IsIn(SUPPORTED_LOCALES)
  language?: string;

  @ApiPropertyOptional({ enum: THEMES })
  @IsOptional()
  @IsIn(THEMES)
  theme?: string;

  @ApiPropertyOptional({ enum: WHO_CAN_MESSAGE })
  @IsOptional()
  @IsIn(WHO_CAN_MESSAGE)
  whoCanMessage?: string;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() showActivityStatus?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowDownloads?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showLikedVideos?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() discoverableByEmail?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() dataSaver?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoplayOnCellular?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() analyticsOptIn?: boolean;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      type: 'object',
      properties: { inApp: { type: 'boolean' }, push: { type: 'boolean' } },
    },
    description: 'Partial update merged per group: `{ "likes": { "push": false } }`',
  })
  @IsOptional()
  @IsObject()
  @IsNotificationPrefs()
  notificationPrefs?: Record<string, { inApp?: boolean; push?: boolean }>;
}

export class ChangeEmailDto {
  @ApiProperty({ example: 'new@example.com' })
  @TrimLowercase()
  @IsEmail({}, { message: 'newEmail must be a valid email address' })
  @MaxLength(254)
  newEmail!: string;

  @ApiPropertyOptional({
    description:
      'Current password (re-authentication). Not needed for accounts without a password ' +
      '(social sign-in only), which must send `mfaCode` instead when MFA is enabled.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  password?: string;

  @ApiPropertyOptional({ example: '123456' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/, { message: 'mfaCode must be 6 digits' })
  mfaCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  recoveryCode?: string;
}

export class ConfirmEmailChangeDto {
  @ApiProperty({ description: 'Token from the confirmation link sent to the new address' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  token!: string;
}

export class RegisterDeviceDto {
  @ApiProperty({ description: 'FCM registration token', maxLength: 4096 })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  token!: string;

  @ApiProperty({ enum: DEVICE_PLATFORMS })
  @IsIn(DEVICE_PLATFORMS)
  platform!: (typeof DEVICE_PLATFORMS)[number];
}

export class DeleteAccountDto {
  @ApiPropertyOptional({
    description:
      'Current password (re-authentication). Not needed for accounts without a password ' +
      '(social sign-in only), which must send `mfaCode` instead when MFA is enabled.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  password?: string;

  @ApiPropertyOptional({ example: '123456' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/, { message: 'mfaCode must be 6 digits' })
  mfaCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  recoveryCode?: string;
}

export class DeletionScheduledDto {
  @ApiProperty({
    format: 'date-time',
    description: 'The account is purged irreversibly after this instant',
  })
  deletionScheduledAt!: string;
}

export class DeviceParamDto {
  @ApiProperty({ description: 'FCM registration token (URL-encoded)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  token!: string;
}
