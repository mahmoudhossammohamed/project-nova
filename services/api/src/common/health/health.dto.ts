import { ApiProperty } from '@nestjs/swagger';

export class HealthIndicatorStatusDto {
  @ApiProperty({ example: 'up', enum: ['up', 'down', 'degraded'] })
  status: string;

  @ApiProperty({ required: false, description: 'Failure reason (only when not up)' })
  message?: string;
}

export class LiveHealthDto {
  @ApiProperty({ example: 'ok' })
  status: string;

  @ApiProperty({ example: 123.4, description: 'Process uptime in seconds' })
  uptime: number;
}

export class ReadyHealthDto {
  @ApiProperty({ example: 'ok', enum: ['ok', 'error'] })
  status: string;

  @ApiProperty({
    description: 'Per-dependency result keyed by name (`database`, `redis`)',
    type: 'object',
    additionalProperties: { $ref: '#/components/schemas/HealthIndicatorStatusDto' },
  })
  details: Record<string, HealthIndicatorStatusDto>;
}
