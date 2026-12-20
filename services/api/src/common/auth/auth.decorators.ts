import {
  applyDecorators,
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { ApiExtension } from '@nestjs/swagger';
import type { Permission } from '@nova/shared-contracts';
import type { Request } from 'express';
import type { AuthUser } from './auth.types';

export const IS_PUBLIC_KEY = 'nova:public';
export const IS_OPTIONAL_AUTH_KEY = 'nova:optional-auth';
export const ALLOW_RESTRICTED_KEY = 'nova:allow-restricted';
export const PERMISSIONS_KEY = 'nova:permissions';
export const REQUIRE_VERIFIED_EMAIL_KEY = 'nova:require-verified-email';
export const REQUIRE_FEATURE_KEY = 'nova:require-feature';

/**
 * No authentication at all (any `Authorization` header is ignored).
 * Documented as `security: []` in OpenAPI.
 */
export const Public = () =>
  applyDecorators(SetMetadata(IS_PUBLIC_KEY, true), ApiExtension('x-auth', 'public'));

/**
 * Works anonymously and personalises when a valid access token is sent. A token that is *present but
 * invalid/expired* is rejected with 401 so clients refresh instead of silently becoming anonymous.
 * Read the viewer with `@CurrentUser()` (undefined when anonymous).
 */
export const OptionalAuth = () =>
  applyDecorators(SetMetadata(IS_OPTIONAL_AUTH_KEY, true), ApiExtension('x-auth', 'optional'));

/**
 * Lets SUSPENDED / BANNED / PENDING_DELETION accounts reach the route (contract §1 “Restricted
 * accounts”): `GET /me`, `/auth/logout*`, `/me/moderation`, `/me/appeals*`, `/me/delete*`.
 */
export const AllowRestricted = () =>
  applyDecorators(
    SetMetadata(ALLOW_RESTRICTED_KEY, true),
    ApiExtension('x-allow-restricted', true),
  );

/** Requires the signed-in user's role to grant **all** listed permissions (`ROLE_PERMISSIONS`). */
export const RequirePermissions = (...permissions: Permission[]) =>
  applyDecorators(
    SetMetadata(PERMISSIONS_KEY, permissions),
    ApiExtension('x-required-permissions', permissions),
  );

/** Requires a verified e-mail address (`403 EMAIL_NOT_VERIFIED` otherwise). */
export const RequireVerifiedEmail = () =>
  applyDecorators(
    SetMetadata(REQUIRE_VERIFIED_EMAIL_KEY, true),
    ApiExtension('x-requires-verified-email', true),
  );

/**
 * Feature-flag gate (`AppSetting` boolean, e.g. `'stories.enabled'`): the route answers
 * `404 FEATURE_DISABLED` while the flag is off – even for anonymous callers. Works on classes too.
 */
export const RequireFeature = (settingKey: string) =>
  applyDecorators(
    SetMetadata(REQUIRE_FEATURE_KEY, settingKey),
    ApiExtension('x-feature-flag', settingKey),
  );

/**
 * Injects the authenticated user (`AuthUser`) or one of its fields: `@CurrentUser() user`,
 * `@CurrentUser('id') userId`. On `@OptionalAuth()` routes the value is `undefined` for anonymous callers.
 */
export const CurrentUser = createParamDecorator(
  (field: keyof AuthUser | undefined, ctx: ExecutionContext) => {
    const user = ctx.switchToHttp().getRequest<Request>().user;
    return field ? user?.[field] : user;
  },
);
