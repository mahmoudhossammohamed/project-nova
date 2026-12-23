import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ANALYTICS_MAX_BATCH, CLIENT_ANALYTICS_EVENT_TYPES } from '@nova/shared-contracts';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export const CLIENT_PLATFORMS = ['ios', 'android', 'web'] as const;

/** Shape of one event; documented for OpenAPI, validated per event by `EventsService` (lenient batches). */
export class ClientEventDto {
  @ApiProperty({ format: 'uuid', description: 'Device-generated idempotency key' })
  eventId!: string;
  @ApiProperty({ enum: CLIENT_ANALYTICS_EVENT_TYPES }) type!: string;
  @ApiProperty({ minimum: 1 }) schemaVersion!: number;
  @ApiProperty({ format: 'date-time' }) occurredAt!: string;
  @ApiProperty({ maxLength: 64 }) sessionId!: string;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) videoId?: string | null;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: 'Type-specific allow-listed properties; unknown keys are dropped',
  })
  properties?: Record<string, string | number | boolean | null>;
}

export class EventBatchDto {
  @ApiProperty({ enum: CLIENT_PLATFORMS })
  @IsIn(CLIENT_PLATFORMS)
  platform!: (typeof CLIENT_PLATFORMS)[number];

  @ApiPropertyOptional({ maxLength: 32, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  appVersion?: string | null;

  /** Elements are validated one by one so a single malformed event does not drop the whole batch. */
  @ApiProperty({ type: [ClientEventDto], maxItems: ANALYTICS_MAX_BATCH })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ANALYTICS_MAX_BATCH)
  events!: unknown[];
}

export class EventBatchResultDto {
  @ApiProperty({ description: 'Events accepted for processing (duplicates are dropped later)' })
  accepted!: number;
  @ApiProperty({ description: 'Events rejected by validation; they must not be retried' })
  rejected!: number;
}
