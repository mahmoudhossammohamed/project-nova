import { applyDecorators, HttpStatus, type Type } from '@nestjs/common';
import { ApiExtraModels, ApiOkResponse, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { ErrorResponseDto } from './error-response.dto';

/**
 * Documents a specific error response with the shared error envelope. The post-processor already adds the
 * generic ones (400/401/403/429/500), so use this for endpoint-specific cases (404, 409, …).
 *
 * ```ts
 * @ApiErrorResponse(409, 'EMAIL_TAKEN | USERNAME_TAKEN')
 * ```
 */
export const ApiErrorResponse = (status: HttpStatus | number, description: string) =>
  ApiResponse({ status, description, type: ErrorResponseDto });

/** `200` response typed as a cursor page: `{ items: Model[], nextCursor: string | null }`. */
export const ApiCursorPageResponse = <T extends Type>(model: T, description?: string) =>
  applyDecorators(
    ApiExtraModels(model),
    ApiOkResponse({
      description,
      schema: {
        type: 'object',
        required: ['items', 'nextCursor'],
        properties: {
          items: { type: 'array', items: { $ref: getSchemaPath(model) } },
          nextCursor: {
            type: 'string',
            nullable: true,
            description: 'Opaque cursor, `null` on the last page',
          },
        },
      },
    }),
  );

/** `200` response typed as an admin page: `{ items, page, pageSize, total, totalPages }`. */
export const ApiAdminPageResponse = <T extends Type>(model: T, description?: string) =>
  applyDecorators(
    ApiExtraModels(model),
    ApiOkResponse({
      description,
      schema: {
        type: 'object',
        required: ['items', 'page', 'pageSize', 'total', 'totalPages'],
        properties: {
          items: { type: 'array', items: { $ref: getSchemaPath(model) } },
          page: { type: 'integer', minimum: 1 },
          pageSize: { type: 'integer', minimum: 1, maximum: 100 },
          total: { type: 'integer', minimum: 0 },
          totalPages: { type: 'integer', minimum: 0 },
        },
      },
    }),
  );
