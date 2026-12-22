import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { Trim } from '../../../common/validation';

const SIX_DIGITS = /^\d{6}$/;

export class MfaStatusDto {
  @ApiProperty() enabled!: boolean;
  @ApiProperty({ description: 'Unused recovery codes left (0 when MFA is off)' })
  recoveryCodesRemaining!: number;
}

export class MfaSetupDto {
  @ApiProperty({ description: 'Base32 shared secret – show it once (manual entry)' })
  secret!: string;
  @ApiProperty({ description: '`otpauth://totp/...` URI; render it as a QR code' })
  otpauthUri!: string;
  @ApiProperty() issuer!: string;
  @ApiProperty() accountName!: string;
}

export class MfaConfirmDto {
  @ApiProperty({ example: '123456', description: 'Code currently shown by the authenticator' })
  @Trim()
  @IsString()
  @Matches(SIX_DIGITS, { message: 'code must be 6 digits' })
  code!: string;
}

export class MfaRecoveryCodesDto {
  @ApiProperty({
    type: [String],
    description: 'Single-use recovery codes. Shown ONCE; only their hashes are stored.',
  })
  recoveryCodes!: string[];
}

/** Re-authentication for changing the second factor: password (when the account has one) + a code. */
export class MfaReauthDto {
  @ApiPropertyOptional({ description: 'Current password (not needed for accounts without one)' })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  password?: string;

  @ApiPropertyOptional({ example: '123456' })
  @IsOptional()
  @Trim()
  @IsString()
  @Matches(SIX_DIGITS, { message: 'mfaCode must be 6 digits' })
  mfaCode?: string;

  @ApiPropertyOptional({ description: 'A recovery code instead of `mfaCode`' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(40)
  recoveryCode?: string;
}

export class PhoneRequestDto {
  @ApiProperty({
    example: '+201001234567',
    description: 'International format (E.164); spaces, dashes and brackets are ignored',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  phone!: string;
}

export class PhoneVerifyDto {
  @ApiProperty({ example: '123456' })
  @Trim()
  @IsString()
  @Matches(SIX_DIGITS, { message: 'code must be 6 digits' })
  code!: string;
}

export class PhoneRemoveDto {
  @ApiPropertyOptional({ description: 'Current password (not needed for accounts without one)' })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  password?: string;
}

export class PhoneCodeSentDto {
  @ApiProperty({ description: 'Seconds the code stays valid' }) expiresInSeconds!: number;
  @ApiProperty({ description: 'Seconds until another code may be requested' })
  resendAfterSeconds!: number;
}

export class OAuthLoginDto {
  @ApiProperty({ description: 'OpenID Connect ID token obtained by the client from the provider' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(8192)
  idToken!: string;

  @ApiPropertyOptional({
    description:
      'The nonce the client sent to the provider. When present the ID token must carry the same ' +
      '(or its SHA-256 hex) value; always send it from mobile/web clients.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  nonce?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(100)
  deviceName?: string;

  @ApiPropertyOptional({ example: '123456', description: 'Required when the account has MFA' })
  @IsOptional()
  @Trim()
  @IsString()
  @Matches(SIX_DIGITS, { message: 'mfaCode must be 6 digits' })
  mfaCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(40)
  recoveryCode?: string;
}

export class OAuthProvidersDto {
  @ApiProperty({ type: [String], enum: ['google', 'apple', 'oidc'] })
  providers!: string[];
}
