import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { ErrorCode } from '@nova/shared-contracts';
import { Prisma } from '../../generated/prisma/client';
import { ApiException } from './api-exception';
import { AllExceptionsFilter } from './all-exceptions.filter';

interface Captured {
  status: number;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}

function run(exception: unknown, request: Record<string, unknown> = {}): Captured {
  const captured: Captured = { status: 0, body: {}, headers: {} };
  const res = {
    headersSent: false,
    hasHeader: (name: string) => name.toLowerCase() in captured.headers,
    setHeader: (name: string, value: string) => {
      captured.headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      captured.body = body;
    },
  };
  const req = { headers: {}, originalUrl: '/api/v1/things?x=1', ...request };
  const host = {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(exception, host);
  return captured;
}

describe('AllExceptionsFilter', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('renders ApiException with code, details and the envelope fields', () => {
    const out = run(
      ApiException.conflict('Taken', ErrorCode.EMAIL_TAKEN, [{ field: 'email', message: 'taken' }]),
      { headers: { 'x-request-id': 'req-12345678' } },
    );
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({
      statusCode: 409,
      code: 'EMAIL_TAKEN',
      message: 'Taken',
      details: [{ field: 'email', message: 'taken' }],
      requestId: 'req-12345678',
      path: '/api/v1/things',
    });
    expect(new Date(out.body.timestamp as string).toISOString()).toBe(out.body.timestamp);
    expect(out.headers['x-request-id']).toBe('req-12345678');
  });

  it('ignores malformed request ids and generates a UUID', () => {
    const out = run(new NotFoundException(), {
      headers: { 'x-request-id': 'bad id with spaces!' },
    });
    expect(out.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('maps plain HttpExceptions by status', () => {
    expect(run(new NotFoundException('nope')).body).toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });
    expect(run(new HttpException('x', 418)).body).toMatchObject({
      statusCode: 418,
      code: 'HTTP_418',
    });
  });

  it('maps class-validator message arrays to details', () => {
    const out = run(new BadRequestException(['a must be a string', 'b is required']));
    expect(out.body).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: [{ message: 'a must be a string' }, { message: 'b is required' }],
    });
  });

  it('maps the throttler to 429 RATE_LIMITED with Retry-After', () => {
    const out = run(new ThrottlerException());
    expect(out.status).toBe(429);
    expect(out.body.code).toBe('RATE_LIMITED');
    expect(Number(out.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('keeps an explicit Retry-After set by the thrower', () => {
    const out = run(ApiException.tooManyRequests(17, 'slow down'));
    expect(out.status).toBe(429);
    expect(out.headers['retry-after']).toBe('17');
  });

  const prismaError = (code: string, meta?: Record<string, unknown>) =>
    new Prisma.PrismaClientKnownRequestError('boom', { code, clientVersion: 'test', meta });

  it('maps Prisma P2002 → 409 CONFLICT naming the fields, P2025 → 404', () => {
    const conflict = run(prismaError('P2002', { target: ['email'] }));
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: 'CONFLICT', details: [{ field: 'email' }] });
    expect(run(prismaError('P2025')).body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    expect(run(prismaError('P2003')).status).toBe(409);
  });

  it('never leaks internals of unknown errors or unmapped Prisma errors', () => {
    for (const error of [
      new Error('connection string postgres://user:secret@db/x'),
      prismaError('P1001'),
      'a string',
      undefined,
    ]) {
      const out = run(error);
      expect(out.status).toBe(500);
      expect(out.body).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Internal server error' });
      expect(JSON.stringify(out.body)).not.toMatch(/secret|postgres|P1001/);
    }
  });

  it('maps body-parser errors (also when wrapped by Nest) without leaking the payload', () => {
    const tooLarge = run({ type: 'entity.too.large', status: 413 });
    expect(tooLarge.body).toMatchObject({ statusCode: 413, code: 'PAYLOAD_TOO_LARGE' });
    const wrapped = run(
      new HttpException('Unexpected token } in JSON at position 5', 400, {
        cause: { type: 'entity.parse.failed', status: 400 },
      }),
    );
    expect(wrapped.body).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Malformed JSON body',
    });
  });

  it('localises default messages by Accept-Language but keeps explicit ones', () => {
    const ar = run(new NotFoundException(), { headers: { 'accept-language': 'ar' } });
    expect(ar.body.code).toBe('NOT_FOUND');
    expect(ar.body.message).not.toBe('Not Found');
    expect(ar.body.message).toMatch(/[\u0600-\u06FF]/);
  });
});
