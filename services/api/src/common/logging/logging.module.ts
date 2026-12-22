import { Module } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { LoggerModule } from 'nestjs-pino';
import { AppConfigService } from '../../config';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

/** Paths (pino `redact` syntax) whose values must never reach the logs. */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-internal-token"]',
  'res.headers["set-cookie"]',
  'password',
  'newPassword',
  'currentPassword',
  'token',
  'accessToken',
  'refreshToken',
  'passwordHash',
  'tokenHash',
  'mfaCode',
  'emailCode',
  'recoveryCode',
  'idToken',
  'code',
  'otp',
  'phone',
  'secret',
  'recoveryCodes',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.passwordHash',
  '*.tokenHash',
  '*.mfaCode',
  '*.emailCode',
  '*.recoveryCode',
  '*.idToken',
  '*.code',
  '*.otp',
  '*.phone',
  '*.secret',
  '*.recoveryCodes',
  '*.authorization',
  '*.cookie',
];

/** Reuses a sane incoming `x-request-id`, otherwise mints one; always echoes it in the response. */
export function generateRequestId(req: IncomingMessage, res: ServerResponse): string {
  const header = req.headers['x-request-id'];
  const incoming = Array.isArray(header) ? header[0] : header;
  const id = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  res.setHeader('x-request-id', id);
  return id;
}

/** Structured logging (nestjs-pino): JSON in production, pretty in development, silent in tests. */
/** `pino-pretty` is a devDependency: images built with production dependencies fall back to JSON logs. */
function hasPinoPretty(): boolean {
  try {
    require.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        pinoHttp: {
          level: config.logLevel,
          genReqId: generateRequestId,
          redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' },
          autoLogging: {
            ignore: (req: IncomingMessage) => (req.url ?? '').startsWith('/health'),
          },
          customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) =>
            err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
          customProps: (req: IncomingMessage) => {
            const userId = (req as unknown as { user?: { id?: string } }).user?.id;
            return userId ? { userId } : {};
          },
          serializers: {
            req: (req: {
              id?: string;
              method?: string;
              url?: string;
              headers?: Record<string, unknown>;
              remoteAddress?: string;
            }) => ({
              id: req.id,
              method: req.method,
              // query strings can carry signatures/tokens – log the path only
              url: (req.url ?? '').split('?')[0],
              remoteAddress: req.remoteAddress,
              userAgent: req.headers?.['user-agent'],
            }),
            res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
          },
          transport:
            config.isProduction || config.isTest || !hasPinoPretty()
              ? undefined
              : {
                  target: 'pino-pretty',
                  options: { singleLine: true, colorize: true, translateTime: 'SYS:HH:MM:ss.l' },
                },
        },
      }),
    }),
  ],
})
export class LoggingModule {}
