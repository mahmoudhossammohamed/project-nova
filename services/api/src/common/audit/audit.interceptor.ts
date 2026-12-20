import {
  applyDecorators,
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
  UseInterceptors,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AuditService } from './audit.service';
import { extractRequestMetadata } from './request-metadata';

export const AUDIT_OPTIONS_KEY = 'nova:audit';

export interface AuditOptions {
  action: string;
  entityType?: string;
  /** Route param holding the entity id (e.g. `'id'`); falls back to `id` of the response body. */
  entityIdParam?: string;
}

/**
 * Records an audit entry after the handler succeeds (actor, role, ip, user agent, entity from the route).
 * The request body is deliberately NOT logged; use `AuditService.log` for richer metadata.
 *
 * ```ts
 * @Audit({ action: 'admin.category.create', entityType: 'category' })
 * ```
 */
export const Audit = (options: AuditOptions) =>
  applyDecorators(SetMetadata(AUDIT_OPTIONS_KEY, options), UseInterceptors(AuditInterceptor));

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const options = this.reflector.get<AuditOptions | undefined>(
      AUDIT_OPTIONS_KEY,
      context.getHandler(),
    );
    if (!options || context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<Request>();
    return next.handle().pipe(
      tap((result) => {
        const meta = extractRequestMetadata(req);
        const fromParam = options.entityIdParam ? req.params[options.entityIdParam] : undefined;
        const fromResult =
          typeof result === 'object' &&
          result !== null &&
          typeof (result as { id?: unknown }).id === 'string'
            ? (result as { id: string }).id
            : undefined;
        void this.audit.log({
          actorId: req.user?.id ?? null,
          actorRole: req.user?.role ?? null,
          action: options.action,
          entityType: options.entityType ?? null,
          entityId: (typeof fromParam === 'string' ? fromParam : undefined) ?? fromResult ?? null,
          metadata: {
            requestId: meta.requestId,
            method: req.method,
            path: req.route?.path ?? req.path,
          },
          ip: meta.ip,
          userAgent: meta.userAgent,
        });
      }),
    );
  }
}
