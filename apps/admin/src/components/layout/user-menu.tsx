'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { logoutAction } from '@/actions/auth';
import { useI18n } from '@/i18n/client';
import { SECURITY_PAGE } from '@/lib/security/mfa';
import { Avatar } from '../ui/user-cell';
import { Badge } from '../ui/badge';
import { useSessionUser } from './session-provider';
import { LocaleSwitch } from './locale-switch';
import { ThemeToggle } from './theme';

export function RoleBadge({ role }: { role: string }) {
  const { t } = useI18n();
  return (
    <Badge tone={role === 'SUPER_ADMIN' ? 'danger' : role === 'ADMIN' ? 'warning' : 'info'}>
      {t.dynamic(`enums.role.${role}`, role)}
    </Badge>
  );
}

export function UserMenu() {
  const { t } = useI18n();
  const user = useSessionUser();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={t('shell.userMenu')}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-full p-0.5 ps-0.5 pe-2 hover:bg-subtle"
      >
        <Avatar user={user} />
        <span className="hidden text-sm font-medium sm:inline">
          {user.displayName || user.username}
        </span>
      </button>
      {open ? (
        <div
          role="group"
          aria-label={t('shell.userMenu')}
          className="absolute end-0 z-40 mt-2 w-72 rounded-lg border border-line bg-surface p-3 shadow-lg"
        >
          <p className="text-xs text-muted">{t('shell.signedInAs')}</p>
          <p className="truncate font-medium">{user.displayName || user.username}</p>
          <p className="truncate text-xs text-muted">{user.email}</p>
          <div className="mt-2">
            <RoleBadge role={user.role} />
          </div>
          <div className="mt-3 border-t border-line pt-3">
            <Link
              href={SECURITY_PAGE}
              onClick={() => setOpen(false)}
              className="block rounded-md px-3 py-2 text-sm font-medium hover:bg-subtle"
            >
              {t('shell.accountSecurity')}
            </Link>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-3">
            <ThemeToggle />
            <LocaleSwitch />
          </div>
          <form action={logoutAction} className="mt-3 border-t border-line pt-3">
            <button
              type="submit"
              className="w-full rounded-md px-3 py-2 text-start text-sm font-medium text-bad hover:bg-bad-soft"
            >
              {t('shell.signOut')}
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
