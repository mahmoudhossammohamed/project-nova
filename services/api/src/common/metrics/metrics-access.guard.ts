import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import type { Request } from 'express';
import { AppConfigService } from '../../config';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * `/metrics` access: 404 while `METRICS_ENABLED` is off; otherwise the caller must present
 * `Authorization: Bearer <METRICS_TOKEN>` or come from an address/CIDR in `METRICS_ALLOWED_IPS`
 * (the client IP honours `TRUST_PROXY`). With both configured either one is sufficient.
 */
@Injectable()
export class MetricsAccessGuard implements CanActivate {
  private readonly allowList = new BlockList();

  constructor(private readonly config: AppConfigService) {
    for (const entry of config.metrics.allowedIps) {
      const [address, prefix] = entry.split('/');
      const family = isIP(address ?? '');
      if (!address || !family) continue;
      const type = family === 4 ? 'ipv4' : 'ipv6';
      if (prefix !== undefined) this.allowList.addSubnet(address, Number(prefix), type);
      else this.allowList.addAddress(address, type);
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const { metrics } = this.config;
    if (!metrics.enabled) throw new NotFoundException();
    const req = context.switchToHttp().getRequest<Request>();

    if (metrics.token) {
      const match = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
      if (match?.[1] && safeEqual(match[1], metrics.token)) return true;
    }
    const ip = (req.ip ?? '').replace(/^::ffff:/, '');
    const family = isIP(ip);
    if (family && this.allowList.check(ip, family === 4 ? 'ipv4' : 'ipv6')) return true;
    throw new ForbiddenException();
  }
}
