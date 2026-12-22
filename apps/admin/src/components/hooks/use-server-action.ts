'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n/client';
import type { ActionResult } from '@/lib/actions/types';
import { MFA_ENROLLMENT_HREF, SECURITY_PAGE, isMfaEnrollmentRequired } from '@/lib/security/mfa';

export interface ServerActionOptions<R> {
  /** Toast shown on success. */
  successMessage?: string;
  /** Toast failures (use for buttons; dialogs render the error inline instead). */
  toastErrors?: boolean;
  onSuccess?: (data: R) => void;
}

type Toaster = { success(m: string): void; error(m: string): void };

/**
 * Wraps a server action: tracks `pending`, converts thrown transport errors into an `ActionResult`,
 * and optionally toasts. After success the action's own `revalidatePath` refreshes the page data.
 */
export function useServerAction<A extends unknown[], R>(
  action: (...args: A) => Promise<ActionResult<R>>,
  toast: Toaster,
  options: ServerActionOptions<R> = {},
) {
  const t = useT();
  const [pending, setPending] = useState(false);
  const optionsRef = useRef(options);
  const toastRef = useRef(toast);
  const router = useRouter();
  const routerRef = useRef(router);
  const pathname = usePathname() ?? '/';
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    optionsRef.current = options;
    toastRef.current = toast;
    routerRef.current = router;
    pathnameRef.current = pathname;
  });

  const run = useCallback(
    async (...args: A): Promise<ActionResult<R>> => {
      setPending(true);
      let result: ActionResult<R>;
      try {
        result = await action(...args);
      } catch {
        // Transport failure (network, expired session answered with a redirect/401).
        result = { ok: false, error: { code: 'NETWORK_ERROR', message: t('errors.generic') } };
      } finally {
        setPending(false);
      }
      const opts = optionsRef.current;
      if (result.ok) {
        if (opts.successMessage) toastRef.current.success(opts.successMessage);
        opts.onSuccess?.(result.data);
      } else {
        if (opts.toastErrors) toastRef.current.error(result.error.message);
        if (result.error.code === 'SESSION_EXPIRED') {
          // Navigating runs the proxy, which lands the user on the login page.
          window.setTimeout(() => routerRef.current.replace('/'), 1200);
        }
        if (
          isMfaEnrollmentRequired(result.error) &&
          !pathnameRef.current.startsWith(SECURITY_PAGE)
        ) {
          routerRef.current.replace(MFA_ENROLLMENT_HREF);
        }
      }
      return result;
    },
    [action, t],
  );

  return { run, pending };
}
