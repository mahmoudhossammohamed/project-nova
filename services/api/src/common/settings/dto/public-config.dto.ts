import { ApiProperty } from '@nestjs/swagger';

export class PublicConfigFeaturesDto {
  @ApiProperty() stories: boolean;
  @ApiProperty() verification: boolean;
  @ApiProperty({ description: 'Whether new accounts can register' }) registration: boolean;
}

export class PublicConfigLimitsDto {
  @ApiProperty({ example: 180 }) maxVideoSeconds: number;
  @ApiProperty({ example: 200 }) maxVideoMb: number;
  @ApiProperty({ example: 10, description: 'Additive: image upload limit' }) maxImageMb: number;
}

export class PublicConfigLinksDto {
  @ApiProperty({ type: String, nullable: true }) privacyPolicyUrl: string | null;
  @ApiProperty({ type: String, nullable: true }) termsOfServiceUrl: string | null;
}

/** Public runtime configuration (contract §3.11). */
export class PublicConfigDto {
  @ApiProperty({ example: 'Nova' }) appName: string;
  @ApiProperty({ type: PublicConfigFeaturesDto }) features: PublicConfigFeaturesDto;
  @ApiProperty({ type: PublicConfigLimitsDto }) limits: PublicConfigLimitsDto;
  @ApiProperty({ example: '0.0.0', description: 'Minimum supported app version' })
  minAppVersion: string;
  @ApiProperty({ type: PublicConfigLinksDto, description: 'Additive' }) links: PublicConfigLinksDto;
  @ApiProperty({
    example: 30,
    description: 'Additive: days an account stays recoverable after a deletion request',
  })
  accountDeletionGraceDays: number;
}
