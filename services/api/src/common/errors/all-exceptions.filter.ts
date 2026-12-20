import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ErrorCode, type ApiErrorBody } from '@nova/shared-contracts';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { resolveLocale } from '../http/locale';
import { ApiException, type ApiErrorDetails } from './api-exception';
import { localizedDefaultMessage } from './error-messages';

interface Mapped {
  statusCode: number;
  code: string;
  message: string;
  details?: ApiErrorDetails;
  headers?: Record<string, string>;
}

const STATUS_CODE: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: ErrorCode.VALIDATION_FAILED,
  [HttpStatus.UNAUTHORIZED]: ErrorCode.UNAUTHORIZED,
  [HttpStatus.FORBIDDEN]: ErrorCode.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ErrorCode.NOT_FOUND,
  [HttpStatus.CONFLICT]: ErrorCode.CONFLICT,
  [HttpStatus.PAYLOAD_TOO_LARGE]: ErrorCode.PAYLOAD_TOO_LARGE,
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.RATE_LIMITED,
};

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

/** Returns the id attached by the logger middleware, a valid `x-request-id` header, or a fresh UUID. */
export function getRequestId(req: Request): string {
  const attached = (req as unknown as { id?: unknown }).id;
  if (typeof attached === 'string' && attached) return attached;
  const header = req.headers['x-request-id'];
  const value = Array.isArray(header) ? header[0] : header;
  return value && REQUEST_ID_PATTERN.test(value) ? value : randomUUID();
}

/** Maps `status`/`type` carrying errors of Express middleware (body-parser / http-errors). */
function mapHttpError(err: { status?: number; statusCode?: number; type?: string }): Mapped | null {
  const status = err.status ?? err.statusCode;
  if (typeof status !== 'number' || status < 400 || status > 599) return null;
  switch (err.type) {
    case 'entity.too.large':
      return {
        statusCode: 413,
        code: ErrorCode.PAYLOAD_TOO_LARGE,
        message: 'Request body is too large',
      };
    case 'entity.parse.failed':
      return { statusCode: 400, code: ErrorCode.VALIDATION_FAILED, message: 'Malformed JSON body' };
    case 'encoding.unsupported':
    case 'charset.unsupported':
      return {
        statusCode: 415,
        code: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
        message: 'Unsupported encoding',
      };
    default:
      return null;
  }
}

function mapPrismaError(err: Prisma.PrismaClientKnownRequestError): Mapped | null {
  switch (err.code) {
    case 'P2002': {
      const target = err.meta?.target;
      const fields = Array.isArray(target)
        ? target.map(String)
        : typeof target === 'string'
          ? [target]
          : [];
      return {
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: 'Resource already exists',
        details: fields.length
          ? fields.map((field) => ({ field, message: 'must be unique' }))
          : undefined,
      };
    }
    case 'P2025':
      return { statusCode: 404, code: ErrorCode.NOT_FOUND, message: 'Resource not found' };
    case 'P2003':
      return {
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: 'Related resource is missing or still in use',
      };
    case 'P2034':
      return {
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: 'Concurrent update, please retry',
      };
    default:
      return null;
  }
}

function messageToDetails(message: unknown): ApiErrorDetails | undefined {
  if (Array.isArray(message)) return message.map((m) => ({ message: String(m) }));
  return undefined;
}

/**
 * Global filter producing the contract error envelope for **every** failure:
 * `{ statusCode, code, message, details?, requestId, timestamp, path }`.
 *
 * - `ApiException` → as thrown; validation → `VALIDATION_FAILED` + `[{ field, message }]`
 * - Prisma `P2002` → 409 `CONFLICT`, `P2025` → 404 `NOT_FOUND`
 * - throttler → 429 `RATE_LIMITED` (+ `Retry-After`)
 * - anything unknown → 500 `INTERNAL_ERROR` without leaking internals (logged with the request id)
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
      return;
    }
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = getRequestId(req);

    const mapped = this.map(exception);
    if (mapped.statusCode >= 500) {
      this.logger.error(
        { requestId, path: req.originalUrl, err: exception },
        exception instanceof Error ? exception.message : 'Unhandled exception',
      );
    }
    if (res.headersSent) return;

    const locale = resolveLocale(req.headers['accept-language']);
    const message = localizedDefaultMessage(mapped.code, locale) ?? mapped.message;
    const body: ApiErrorBody = {
      statusCode: mapped.statusCode,
      code: mapped.code,
      message,
      ...(mapped.details !== undefined ? { details: mapped.details } : {}),
      requestId,
      timestamp: new Date().toISOString(),
      path: req.originalUrl.split('?')[0] ?? req.originalUrl,
    };

    for (const [name, value] of Object.entries(mapped.headers ?? {})) res.setHeader(name, value);
    if (!res.hasHeader('x-request-id')) res.setHeader('x-request-id', requestId);
    if (mapped.statusCode === 429 && !res.hasHeader('Retry-After'))
      res.setHeader('Retry-After', '60');
    res.status(mapped.statusCode).json(body);
  }

  private map(exception: unknown): Mapped {
    if (exception instanceof ApiException) {
      return {
        statusCode: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        details: exception.details,
        headers: exception.headers,
      };
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const mapped = mapPrismaError(exception);
      if (mapped) return mapped;
    } else if (exception instanceof HttpException) {
      // Nest wraps body-parser / http-errors failures; the original carries the precise `type`.
      const fromCause =
        typeof exception.cause === 'object' && exception.cause !== null
          ? mapHttpError(exception.cause as { status?: number; statusCode?: number; type?: string })
          : null;
      if (fromCause) return fromCause;
      const status = exception.getStatus();
      const response = exception.getResponse();
      const raw =
        typeof response === 'object' && response !== null
          ? (response as { message?: unknown; code?: unknown })
          : { message: response };
      const code =
        typeof raw.code === 'string' ? raw.code : (STATUS_CODE[status] ?? `HTTP_${status}`);
      const message = Array.isArray(raw.message)
        ? 'Validation failed'
        : status === HttpStatus.TOO_MANY_REQUESTS
          ? 'Too many requests, please try again later'
          : typeof raw.message === 'string'
            ? raw.message
            : exception.message;
      return { statusCode: status, code, message, details: messageToDetails(raw.message) };
    } else if (typeof exception === 'object' && exception !== null) {
      const mapped = mapHttpError(
        exception as { status?: number; statusCode?: number; type?: string },
      );
      if (mapped) return mapped;
    }
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ErrorCode.INTERNAL_ERROR,
      message: 'Internal server error',
    };
  }
}
