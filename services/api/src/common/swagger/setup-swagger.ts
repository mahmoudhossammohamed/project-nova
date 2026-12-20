import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import type {
  OperationObject,
  ResponseObject,
} from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { ErrorDetailDto, ErrorResponseDto } from './error-response.dto';

export const SWAGGER_PATH = 'api/docs';
export const SWAGGER_JSON_PATH = 'api/docs-json';

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'] as const;

/** Tag per module – keep in sync with the `@ApiTags(...)` of the controllers. */
export const API_TAGS: ReadonlyArray<[name: string, description: string]> = [
  ['Auth', 'Registration, login, token refresh, sessions, e-mail verification and password reset'],
  [
    'Me',
    'The signed-in user: profile, settings, privacy, devices, e-mail change, data export, account deletion',
  ],
  ['Config', 'Public runtime configuration'],
  ['Health', 'Liveness / readiness probes (unversioned, unprefixed)'],
  ['Users', 'Public profiles'],
  ['Videos', 'Video upload, publishing and playback metadata'],
  ['Feed', 'Home / following / explore feeds'],
  ['Social', 'Follows, blocks and follow requests'],
  ['Comments', 'Video comments'],
  ['Projects', 'Portfolio projects'],
  ['Messaging', 'Conversations and messages'],
  ['Notifications', 'In-app notifications and push preferences'],
  ['Search', 'Search and discovery'],
  ['Stories', '24-hour stories'],
  ['Share', 'Share links and share tracking'],
  ['Moderation', 'Reports, appeals and moderation queue'],
  ['Admin', 'Admin console APIs'],
  ['Analytics', 'Creator analytics'],
  ['Uploads', 'Signed upload targets and media assets'],
  ['Categories', 'Content categories'],
  ['Internal', 'Service-to-service callbacks (video worker); guarded by the internal token'],
];

const DESCRIPTION = [
  'REST API of PROJECT_NOVA. Base path `/api/v1`; health probes live at `/health/live` and `/health/ready`.',
  '',
  '**Authentication** – `Authorization: Bearer <access token>` (JWT, 15 min). Refresh with `POST /auth/refresh`.',
  '**Errors** – every failure uses the envelope `{ statusCode, code, message, details?, requestId, timestamp, path }`.',
  '**Pagination** – app endpoints use `?limit&cursor` → `{ items, nextCursor }`; admin tables use `?page&pageSize&q&sort&order`.',
  '**Restricted accounts** – suspended / banned / pending-deletion accounts can only call routes marked `x-allow-restricted`.',
].join('\n');

function standardResponse(description: string): ResponseObject {
  return {
    description,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponseDto' } } },
  };
}

/**
 * Post-processes the generated document: applies the per-route auth mode (`@Public()` /
 * `@OptionalAuth()`) as `security` and adds the standard error responses to every operation.
 */
export function enrichOpenApiDocument(document: OpenAPIObject): OpenAPIObject {
  for (const [path, item] of Object.entries(document.paths)) {
    const isProbe = path.startsWith('/health/');
    for (const method of HTTP_METHODS) {
      const operation = item[method] as (OperationObject & Record<string, unknown>) | undefined;
      if (!operation) continue;
      const mode = (operation['x-auth'] as string | undefined) ?? 'user';
      operation.security =
        mode === 'public' ? [] : mode === 'optional' ? [{}, { bearer: [] }] : [{ bearer: [] }];

      const responses = (operation.responses ??= {});
      const add = (status: string, description: string) => {
        responses[status] ??= standardResponse(description);
      };
      const hasInput = Boolean(operation.requestBody) || (operation.parameters?.length ?? 0) > 0;
      if (hasInput)
        add('400', 'Validation failed (`VALIDATION_FAILED`, `WEAK_PASSWORD`, `TOKEN_INVALID`, …)');
      if (mode !== 'public') {
        add(
          '401',
          'Missing, invalid or expired access token (`UNAUTHORIZED`, `TOKEN_INVALID`, `TOKEN_EXPIRED`)',
        );
      }
      if (mode === 'user') {
        add(
          '403',
          'Account restricted (`ACCOUNT_SUSPENDED`, `ACCOUNT_BANNED`, `ACCOUNT_PENDING_DELETION`, `EMAIL_NOT_VERIFIED`) or `INSUFFICIENT_PERMISSIONS`',
        );
      }
      if (!isProbe) add('429', 'Rate limited (`RATE_LIMITED`); see the `Retry-After` header');
      add('500', 'Unexpected server error (`INTERNAL_ERROR`)');
    }
  }
  return document;
}

/** Builds the full OpenAPI document of a running (or initialised) application. */
export function createOpenApiDocument(app: INestApplication, version = '0.1.0'): OpenAPIObject {
  const builder = new DocumentBuilder()
    .setTitle('PROJECT_NOVA API')
    .setDescription(DESCRIPTION)
    .setVersion(version)
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'bearer');
  for (const [name, description] of API_TAGS) builder.addTag(name, description);

  const document = SwaggerModule.createDocument(app, builder.build(), {
    extraModels: [ErrorResponseDto, ErrorDetailDto],
    operationIdFactory: (controllerKey, methodKey) =>
      `${controllerKey.replace(/Controller$/, '')}_${methodKey}`,
  });
  return enrichOpenApiDocument(document);
}

/** Mounts Swagger UI at `/api/docs` and the raw document at `/api/docs-json`. */
export function setupSwagger(app: INestApplication): void {
  SwaggerModule.setup(SWAGGER_PATH, app, createOpenApiDocument(app), {
    jsonDocumentUrl: SWAGGER_JSON_PATH,
    customSiteTitle: 'PROJECT_NOVA API',
    swaggerOptions: { persistAuthorization: true, displayRequestDuration: true },
  });
}
