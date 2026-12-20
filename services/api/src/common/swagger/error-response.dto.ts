import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ErrorDetailDto {
  @ApiPropertyOptional({ example: 'email' })
  field?: string;

  @ApiProperty({ example: 'email must be an email' })
  message: string;
}

/** Error envelope returned by every failing request (contract §1). */
export class ErrorResponseDto {
  @ApiProperty({ example: 400 })
  statusCode: number;

  @ApiProperty({ example: 'VALIDATION_FAILED', description: 'Machine-readable `ErrorCode`' })
  code: string;

  @ApiProperty({ example: 'Validation failed' })
  message: string;

  @ApiPropertyOptional({
    description: 'Validation errors `[{ field, message }]`, or an object with extra context',
    oneOf: [
      { type: 'array', items: { $ref: '#/components/schemas/ErrorDetailDto' } },
      { type: 'object', additionalProperties: true },
    ],
  })
  details?: ErrorDetailDto[] | Record<string, unknown>;

  @ApiProperty({
    example: '5f0e8a54-7b0c-4c6d-9d3b-2f0f2f1d9c11',
    description: 'Echo of `x-request-id`',
  })
  requestId: string;

  @ApiProperty({ example: '2025-01-01T12:00:00.000Z' })
  timestamp: string;

  @ApiProperty({ example: '/api/v1/auth/login' })
  path: string;
}

/** Cursor page envelope `{ items, nextCursor }` – extend with a typed `items` in each endpoint's DTO. */
export class CursorPageMetaDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Opaque cursor for the next page, `null` at the end',
  })
  nextCursor: string | null;
}
