import { VersioningType, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request } from 'express';
import helmet from 'helmet';
import type { IncomingMessage } from 'node:http';
import { Logger } from 'nestjs-pino';
import { AppConfigService } from './config';
import { RealtimeIoAdapter } from './modules/messaging/realtime-io.adapter';
import { SWAGGER_PATH, setupSwagger } from './common/swagger';

/** Routes served without the `/api` prefix and without a version (infrastructure probes and the public share pages / app-link files). */
export const UNPREFIXED_ROUTES = [
  'health/live',
  'health/ready',
  'metrics',
  'u/:username',
  'v/:id',
  'p/:id',
  '.well-known/assetlinks.json',
  '.well-known/apple-app-site-association',
];

/** Responses of these routes carry credentials or personal data (`Cache-Control: no-store`). */
const NO_STORE_PATHS = /^\/api\/v\d+\/(auth|me|admin)(\/|$)/;

/** `POST /events` is public, so its body is capped far below `BODY_LIMIT` (a full batch is about 30 kB). */
const EVENTS_BODY_LIMIT = '64kb';
const EVENTS_PATH = /^\/api\/v\d+\/events\/?$/i;

/** body-parser `type` predicate: an events request with the given content type. */
const isEventsBody = (contentType: RegExp) => (req: IncomingMessage) =>
  EVENTS_PATH.test((req as Request).path) && contentType.test(req.headers['content-type'] ?? '');

const baseHelmet = helmet({
  // The API only serves JSON and media; a strict CSP is safe. Media may be embedded cross-origin.
  contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});

const swaggerHelmet = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      frameAncestors: ["'none'"],
    },
  },
});

/**
 * Applies everything that is not module wiring: logger, security headers, CORS allow-list, proxy trust,
 * body limits, prefix/versioning, shutdown hooks and Swagger. Shared by `main.ts`, the e2e tests and the
 * OpenAPI export so all of them see identical routes.
 */
export function configureApp(
  app: NestExpressApplication,
  options: { swagger?: boolean } = {},
): void {
  const config = app.get(AppConfigService);

  app.useLogger(app.get(Logger));
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  // Registered first: a parser skips requests whose body an earlier one already read.
  app.useBodyParser('json', {
    limit: EVENTS_BODY_LIMIT,
    type: isEventsBody(/^application\/json\b/i),
  });
  app.useBodyParser('urlencoded', {
    limit: EVENTS_BODY_LIMIT,
    extended: false,
    type: isEventsBody(/^application\/x-www-form-urlencoded\b/i),
  });
  app.useBodyParser('json', { limit: config.bodyLimit });
  app.useBodyParser('urlencoded', { limit: config.bodyLimit, extended: false });

  app.use((req: { path: string }, res: unknown, next: () => void) => {
    const handler = req.path.startsWith(`/${SWAGGER_PATH}`) ? swaggerHelmet : baseHelmet;
    (handler as unknown as (...args: unknown[]) => void)(req, res, next);
  });

  // Credentials, tokens, account data: never cached by browsers, proxies or CDNs.
  app.use(
    (
      req: { path: string },
      res: { setHeader(name: string, value: string): void },
      next: () => void,
    ) => {
      if (NO_STORE_PATHS.test(req.path)) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Pragma', 'no-cache');
      }
      next();
    },
  );

  const allowed = new Set(config.corsOrigins);
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      // Requests without an Origin header (mobile apps, curl, server-to-server) are not CORS requests.
      callback(null, !origin || allowed.has(origin));
    },
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Accept',
      'Accept-Language',
      'X-Request-Id',
      'Range',
    ],
    exposedHeaders: ['X-Request-Id', 'Retry-After', 'Content-Range', 'Accept-Ranges'],
    maxAge: 600,
  });

  app.setGlobalPrefix('api', { exclude: UNPREFIXED_ROUTES });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.enableShutdownHooks();
  app.useWebSocketAdapter(new RealtimeIoAdapter(app));

  if (options.swagger ?? config.swaggerEnabled) setupSwagger(app as INestApplication);
}
