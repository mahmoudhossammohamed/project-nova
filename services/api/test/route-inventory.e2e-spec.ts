import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, Reflector } from '@nestjs/core';
import {
  ALLOW_RESTRICTED_KEY,
  IS_OPTIONAL_AUTH_KEY,
  IS_PUBLIC_KEY,
  PERMISSIONS_KEY,
} from '../src/common/auth/auth.decorators';
import { InternalTokenGuard } from '../src/modules/internal/internal-token.guard';
import { createTestApp, type TestApp } from './helpers/test-app';

const SNAPSHOT = path.resolve(__dirname, 'route-inventory.snapshot.json');
const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD'];

interface RouteInfo {
  route: string;
  mode: 'public' | 'optional' | 'authenticated';
  permissions: string[];
  restricted: boolean;
  internalToken: boolean;
}

/**
 * Route inventory: every HTTP route with its auth mode. Authenticated is the secure default; anything
 * `public`/`optional`/`restricted`-reachable must be reviewed and recorded in the committed snapshot
 * (`UPDATE_ROUTE_INVENTORY=1 npm run test:e2e -- route-inventory` regenerates it).
 */
describe('Route inventory (e2e)', () => {
  let ctx: TestApp;
  let routes: RouteInfo[] = [];

  beforeAll(async () => {
    ctx = await createTestApp();
    const reflector = ctx.get<Reflector>(Reflector);
    const discovery = ctx.get<DiscoveryService>(DiscoveryService);
    for (const wrapper of discovery.getControllers()) {
      const { instance, metatype } = wrapper;
      if (!instance || !metatype) continue;
      const rawPath = Reflect.getMetadata(PATH_METADATA, metatype);
      const base = (Array.isArray(rawPath) ? rawPath[0] : (rawPath ?? '')) as string;
      const prototype = Object.getPrototypeOf(instance);
      for (const name of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler);
        if (method === undefined) continue;
        const sub = Reflect.getMetadata(PATH_METADATA, handler) as string | string[];
        const targets = [handler, metatype];
        const guards = [
          ...(Reflect.getMetadata(GUARDS_METADATA, metatype) ?? []),
          ...(Reflect.getMetadata(GUARDS_METADATA, handler) ?? []),
        ];
        const isPublic = reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets) === true;
        const isOptional =
          reflector.getAllAndOverride<boolean>(IS_OPTIONAL_AUTH_KEY, targets) === true;
        routes.push({
          route:
            `${METHODS[method as RequestMethod]} /` +
            [base, Array.isArray(sub) ? sub[0] : sub]
              .join('/')
              .split('/')
              .filter(Boolean)
              .join('/'),
          mode: isPublic ? 'public' : isOptional ? 'optional' : 'authenticated',
          permissions: reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, targets) ?? [],
          restricted: reflector.getAllAndOverride<boolean>(ALLOW_RESTRICTED_KEY, targets) === true,
          internalToken: guards.includes(InternalTokenGuard),
        });
      }
    }
    routes = routes.sort((a, b) => a.route.localeCompare(b.route));
  });
  afterAll(() => ctx.close());

  it('discovers the API surface', () => {
    expect(routes.length).toBeGreaterThanOrEqual(150);
  });

  it('matches the reviewed inventory (new/changed auth modes need an explicit review)', () => {
    const current = routes.map(
      (r) =>
        `${r.route} | ${r.mode}${r.internalToken ? '+internal-token' : ''}` +
        `${r.restricted ? ' | restricted-ok' : ''}${r.permissions.length ? ` | ${r.permissions.join(',')}` : ''}`,
    );
    if (process.env.UPDATE_ROUTE_INVENTORY === '1') {
      writeFileSync(SNAPSHOT, JSON.stringify(current, null, 2) + '\n');
    }
    expect(current).toEqual(JSON.parse(readFileSync(SNAPSHOT, 'utf8')));
  });

  it('every /admin route requires an authenticated caller with explicit permissions', () => {
    const offenders = routes.filter(
      (r) =>
        /^(GET|POST|PUT|PATCH|DELETE) \/admin\b/.test(r.route) &&
        (r.mode !== 'authenticated' || r.permissions.length === 0),
    );
    expect(offenders).toEqual([]);
  });

  it('public/optional routes never sit under admin, me, internal-less internal paths', () => {
    const offenders = routes.filter(
      (r) =>
        r.mode !== 'authenticated' &&
        (/ \/(admin|analytics|notifications|conversations)\b/.test(r.route) ||
          (/ \/me\b/.test(r.route) && r.route !== 'POST /me/email/confirm') ||
          (/ \/internal\b/.test(r.route) && !r.internalToken)),
    );
    expect(offenders).toEqual([]);
  });

  it('only the internal controller carries the internal-token guard, and it covers all its routes', () => {
    const internal = routes.filter((r) => / \/internal\b/.test(r.route));
    expect(internal.length).toBeGreaterThan(0);
    expect(internal.every((r) => r.internalToken && r.mode === 'public')).toBe(true);
    expect(routes.filter((r) => r.internalToken && !/ \/internal\b/.test(r.route))).toEqual([]);
  });

  it('restricted (suspended/banned) accounts only reach the reviewed self-service routes', () => {
    const allowed = routes.filter((r) => r.restricted).map((r) => r.route);
    for (const route of allowed) {
      expect(route).toMatch(
        / \/(me|auth|me\/moderation|me\/appeals|me\/delete|config|notifications)/,
      );
    }
  });
});
