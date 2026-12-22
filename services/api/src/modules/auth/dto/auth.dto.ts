import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsValidUsername, Trim, TrimLowercase } from '../../../common/validation';
import { MeViewDto } from '../../../common/presenters';

/** Upper bound that only protects the hashing cost; the real policy is `WEAK_PASSWORD` (8–128 chars). */
const PASSWORD_INPUT_LIMIT = 1024;

export class RegisterDto {
  @ApiProperty({ example: 'ada@example.com', maxLength: 254 })
  @TrimLowercase()
  @IsEmail({}, { message: 'email must be a valid email address' })
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    example: 'correct-horse-9',
    minLength: 8,
    maxLength: 128,
    description:
      '8–128 characters with at least one letter and one digit (`WEAK_PASSWORD` otherwise)',
  })
  @IsString()
  @MaxLength(PASSWORD_INPUT_LIMIT)
  password!: string;

  @ApiProperty({
    example: 'ada.lovelace',
    description:
      '3–30 chars of `a-z 0-9 . _`, no leading/trailing `.`/`_`, no `..`; stored lowercase',
  })
  @TrimLowercase()
  @IsString()
  @IsValidUsername()
  username!: string;

  @ApiPropertyOptional({
    example: 'Ada Lovelace',
    maxLength: 50,
    description: 'Defaults to the username',
  })
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  displayName?: string;
}

export class LoginDto {
  @ApiPropertyOptional({
    description: 'Email address or username (canonical field)',
    example: 'ada@example.com',
  })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(254)
  identifier?: string;

  @ApiPropertyOptional({ description: 'Alias of `identifier` (an email address)' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ description: 'Alias of `identifier` (a username)' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(254)
  username?: string;

  @ApiProperty({ example: 'correct-horse-9' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_INPUT_LIMIT)
  password!: string;

  @ApiPropertyOptional({ example: 'Pixel 9 · Android 16', maxLength: 100 })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(100)
  deviceName?: string;

  @ApiPropertyOptional({
    example: '123456',
    description:
      'Six-digit authenticator code. Required when the account has two-factor authentication: the first ' +
      'attempt without it answers `401 MFA_REQUIRED` (password was correct), repeat it with this field.',
  })
  @IsOptional()
  @Trim()
  @IsString()
  @Matches(/^\d{6}$/, { message: 'mfaCode must be 6 digits' })
  mfaCode?: string;

  @ApiPropertyOptional({
    example: 'abcd-efgh-ijkl-mnop',
    description: 'Single-use recovery code, instead of `mfaCode`',
  })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(40)
  recoveryCode?: string;
}

export class RefreshTokenDto {
  @ApiProperty({ description: 'Opaque refresh token issued by login/register/refresh' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  refreshToken!: string;
}

export class LogoutDto {
  @ApiPropertyOptional({
    description:
      'Refresh token of the session to end. Omit to end the session of the access token.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  refreshToken?: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'ada@example.com' })
  @TrimLowercase()
  @IsEmail({}, { message: 'email must be a valid email address' })
  @MaxLength(254)
  email!: string;
}

export class ResetPasswordDto {
  @ApiProperty({ description: 'Token from the reset link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  token!: string;

  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString()
  @MaxLength(PASSWORD_INPUT_LIMIT)
  newPassword!: string;
}

export class VerifyEmailDto {
  @ApiProperty({ description: 'Token from the verification link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  token!: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_INPUT_LIMIT)
  currentPassword!: string;

  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString()
  @MaxLength(PASSWORD_INPUT_LIMIT)
  newPassword!: string;
}

export class UsernameAvailabilityQueryDto {
  @ApiProperty({ example: 'ada.lovelace' })
  @TrimLowercase()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  username!: string;
}

export class AuthTokensDto {
  @ApiProperty({ description: 'JWT (HS256), send as `Authorization: Bearer <accessToken>`' })
  accessToken!: string;
  @ApiProperty({ description: 'Opaque 256-bit token; rotated on every use' })
  refreshToken!: string;
  @ApiProperty({ example: 900, description: 'Access token lifetime in seconds' })
  expiresIn!: number;
  @ApiProperty({ enum: ['Bearer'] })
  tokenType!: 'Bearer';
}

export class AuthResponseDto {
  @ApiProperty({ type: MeViewDto }) user!: MeViewDto;
  @ApiProperty({ type: AuthTokensDto }) tokens!: AuthTokensDto;
}

export class SessionDto {
  @ApiProperty({ format: 'uuid', description: 'Session id (refresh-token family)' })
  id!: string;
  @ApiProperty({ nullable: true, type: String }) deviceName!: string | null;
  @ApiProperty({ nullable: true, type: String }) ipAddress!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) lastUsedAt!: string | null;
  @ApiProperty({ description: 'The session of the access token used for this request' })
  isCurrent!: boolean;
}

export class UsernameAvailabilityDto {
  @ApiProperty() available!: boolean;
  @ApiPropertyOptional({
    enum: ['TOO_SHORT', 'TOO_LONG', 'INVALID_CHARACTERS', 'INVALID_FORMAT', 'RESERVED', 'TAKEN'],
  })
  reason?: string;
}
