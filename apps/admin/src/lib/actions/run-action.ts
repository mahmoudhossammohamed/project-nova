import 'server-only';
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { hasPermission, type Permission } from '@nova/shared-contracts';
import type { z } from 'zod';
import { getTranslator } from '@/i18n/server';
import type { Translator } from '@/i18n/translate';
import { getSession } from '@/lib/auth/guards';
import type { SessionData } from '@/lib/auth/session';
import type { AdminApi } from '@/lib/api/admin-api';
import { ApiError, SessionExpiredError, SessionRefreshRequiredError } from '@/lib/api/errors';
import { getAdminApi } from '@/lib/api/server';
import { actionFail, actionOk, type ActionError, type ActionResult } from './types';

export interface RunActionOptions<S extends z.ZodType, R> {
  /**
   * The caller needs at least one of these permissions (UI hint mirrored from the API). Omit for
   * self-service actions every staff member may perform (e.g. managing their own MFA).
   */
  permission?: Permission | readonly Permission[];
  schema: S;
  input: unknown;
  /** Role-dependent rules that cannot live in the schema; returns `{ field: i18nKey }` on failure. */
  check?: (data: z.output<S>, session: SessionData) => Record<string, string> | undefined;
  handler: (data: z.output<S>, ctx: { api: AdminApi; session: SessionData }) => Promise<R>;
  /** Paths to revalidate; defaults to the whole app (admin data is always live). */
  revalidate?: Array<[path: string, type?: 'page' | 'layout']>;
}

function translateKey(t: Translator, message: string): string {
  return message.startsWith('validation.') ? t.dynamic(message, message) : message;
}

function apiErrorMessage(t: Translator, error: ApiError): string {
  const known = t.dynamic(`errors.codes.${error.code}`, '');
  if (known) return known;
  if (error.status === 429) return t.dynamic('errors.codes.RATE_LIMITED');
  if (error.status >= 500) return t.dynamic('errors.generic');
  return error.message || t.dynamic('errors.generic');
}

/**
 * Shared pipeline of every mutating server action: session → permission → zod validation → API call
 * → cache revalidation, returning a serialisable `ActionResult`. The API remains the authority; the
 * permission check only avoids pointless calls and gives a precise message.
 */
export async function runAction<S extends z.ZodType, R>(
  opts: RunActionOptions<S, R>,
): Promise<ActionResult<R>> {
  const t = await getTranslator();
  const session = await getSession();
  if (!session) {
    return actionFail({
      code: 'SESSION_EXPIRED',
      message: t.dynamic('errors.codes.SESSION_EXPIRED'),
    });
  }
  const needed = opts.permission === undefined ? [] : [opts.permission].flat();
  if (needed.length > 0 && !needed.some((p: Permission) => hasPermission(session.user.role, p))) {
    return actionFail({ code: 'FORBIDDEN', message: t.dynamic('errors.codes.FORBIDDEN') });
  }

  const parsed = opts.schema.safeParse(opts.input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      // `values.name` → `name`: forms bind errors to their own field names.
      const path = issue.path
        .map(String)
        .filter((p) => p !== 'values')
        .join('.');
      const key = path || '_';
      if (!(key in fieldErrors)) fieldErrors[key] = translateKey(t, issue.message);
    }
    return actionFail({
      code: 'VALIDATION_FAILED',
      message: t.dynamic('errors.codes.VALIDATION_FAILED'),
      fieldErrors,
    });
  }

  const violations = opts.check?.(parsed.data, session);
  if (violations && Object.keys(violations).length > 0) {
    return actionFail({
      code: 'VALIDATION_FAILED',
      message: t.dynamic('errors.codes.VALIDATION_FAILED'),
      fieldErrors: Object.fromEntries(
        Object.entries(violations).map(([k, v]) => [k, translateKey(t, v)]),
      ),
    });
  }

  try {
    const api = await getAdminApi();
    const data = await opts.handler(parsed.data, { api, session });
    for (const [path, type] of opts.revalidate ?? [['/', 'layout']]) revalidatePath(path, type);
    return actionOk(data);
  } catch (error) {
    return mapActionError(error, t);
  }
}

function mapActionError(error: unknown, t: Translator): ActionResult<never> {
  if (error instanceof SessionExpiredError || error instanceof SessionRefreshRequiredError) {
    return actionFail({
      code: 'SESSION_EXPIRED',
      message: t.dynamic('errors.codes.SESSION_EXPIRED'),
    });
  }
  if (error instanceof ApiError) {
    const fieldErrors = error.fieldErrors;
    const failure: ActionError = {
      code: error.code,
      message: apiErrorMessage(t, error),
      requestId: error.requestId,
      ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
    };
    return actionFail(failure);
  }
  unstable_rethrow(error);
  console.error(
    '[admin] unexpected action failure',
    error instanceof Error ? error.name : 'unknown',
  );
  return actionFail({ code: 'INTERNAL_ERROR', message: t.dynamic('errors.generic') });
}
