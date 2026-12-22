'use client';

import { useState } from 'react';
import { Permission, USER_ROLES, type UserRole } from '@nova/shared-contracts';
import {
  banUserAction,
  changeUserRoleAction,
  restoreUserAction,
  restrictUserAction,
  revokeVerificationAction,
  suspendUserAction,
  verifyUserAction,
} from '@/actions/users';
import { useServerAction } from '@/components/hooks/use-server-action';
import { useCan, useSessionUser } from '@/components/layout/session-provider';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { SelectField, TextField } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { useEnumLabel } from '@/components/ui/badge';
import { useT } from '@/i18n/client';
import type { ActionResult } from '@/lib/actions/types';

export interface ManagedUser {
  id: string;
  name: string;
  status: string;
  role: UserRole;
  isVerified: boolean;
}

type DialogKind = 'suspend' | 'restrict' | 'ban' | 'restore' | 'verify' | 'revoke' | 'role' | null;

/** `<input type="datetime-local">` value → ISO instant (interpreted in the browser's time zone). */
export function localInputToIso(value: string): string | undefined {
  if (!value) return undefined;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

/** Account actions for one user. Visibility is a UI hint from the role matrix; the API enforces it again. */
export function UserActions({ user }: { user: ManagedUser }) {
  const t = useT();
  const toast = useToast();
  const me = useSessionUser();
  const canSuspend = useCan(Permission.USERS_SUSPEND);
  const canBan = useCan(Permission.USERS_BAN);
  const canVerify = useCan(Permission.VERIFICATION_REVIEW);
  const canRole = useCan(Permission.USERS_ROLE);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const close = (open: boolean) => !open && setDialog(null);

  const suspend = useServerAction(suspendUserAction, toast, {
    successMessage: t('users.toasts.suspended'),
  });
  const ban = useServerAction(banUserAction, toast, { successMessage: t('users.toasts.banned') });
  const restrict = useServerAction(restrictUserAction, toast, {
    successMessage: t('users.toasts.restricted'),
  });
  const restore = useServerAction(restoreUserAction, toast, {
    successMessage: t('users.toasts.restored'),
  });
  const verify = useServerAction(verifyUserAction, toast, {
    successMessage: t('users.toasts.verified'),
  });
  const revoke = useServerAction(revokeVerificationAction, toast, {
    successMessage: t('users.toasts.revoked'),
  });
  const changeRole = useServerAction(changeUserRoleAction, toast, {
    successMessage: t('users.toasts.roleChanged'),
  });

  const [until, setUntil] = useState('');
  const [untilError, setUntilError] = useState<string | null>(null);
  const [role, setRole] = useState<UserRole>(user.role);
  const label = useEnumLabel();

  const isActive = user.status === 'ACTIVE';
  const canBeSuspended =
    isActive || user.status === 'PENDING_VERIFICATION' || user.status === 'RESTRICTED';
  const canBeRestricted = isActive || user.status === 'PENDING_VERIFICATION';
  const isRestrictable = canBeSuspended || user.status === 'SUSPENDED';
  const isRestricted =
    user.status === 'SUSPENDED' || user.status === 'BANNED' || user.status === 'RESTRICTED';
  const mustSetUntil = me.role === 'MODERATOR';
  const name = user.name;

  const open = (kind: Exclude<DialogKind, null>) => {
    setUntil('');
    setUntilError(null);
    setRole(user.role);
    setDialog(kind);
  };

  const suspendConfirm = async ({ reason }: { reason: string }): Promise<ActionResult<unknown>> => {
    const result = await suspend.run({
      id: user.id,
      reason,
      ...(until ? { until: localInputToIso(until) } : {}),
    });
    if (!result.ok) setUntilError(result.error.fieldErrors?.until ?? null);
    return result;
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {canSuspend && canBeSuspended ? (
          <Button variant="secondary" onClick={() => open('suspend')}>
            {t('users.actions.suspend')}
          </Button>
        ) : null}
        {canSuspend && canBeRestricted ? (
          <Button variant="secondary" onClick={() => open('restrict')}>
            {t('users.actions.restrict')}
          </Button>
        ) : null}
        {canBan && isRestrictable ? (
          <Button variant="danger" onClick={() => open('ban')}>
            {t('users.actions.ban')}
          </Button>
        ) : null}
        {(canSuspend || canBan) && isRestricted ? (
          <Button variant="primary" onClick={() => open('restore')}>
            {t('users.actions.restore')}
          </Button>
        ) : null}
        {canVerify && !user.isVerified ? (
          <Button variant="secondary" onClick={() => open('verify')}>
            {t('users.actions.verify')}
          </Button>
        ) : null}
        {canVerify && user.isVerified ? (
          <Button variant="secondary" onClick={() => open('revoke')}>
            {t('users.actions.revokeVerification')}
          </Button>
        ) : null}
        {canRole ? (
          <Button variant="secondary" onClick={() => open('role')}>
            {t('users.actions.changeRole')}
          </Button>
        ) : null}
      </div>

      <ConfirmDialog
        open={dialog === 'suspend'}
        onOpenChange={close}
        title={t('users.dialogs.suspendTitle', { name })}
        description={t('users.dialogs.suspendDescription')}
        confirmLabel={t('users.actions.suspend')}
        reason={{ required: true, help: t('users.dialogs.reasonHelp') }}
        beforeConfirm={() => {
          if (mustSetUntil && !until) {
            setUntilError(t('validation.untilRequired'));
            return false;
          }
          setUntilError(null);
          return true;
        }}
        onConfirm={suspendConfirm}
      >
        <TextField
          label={t('users.dialogs.suspendUntil')}
          type="datetime-local"
          value={until}
          onChange={(e) => setUntil(e.target.value)}
          required={mustSetUntil}
          help={
            mustSetUntil
              ? t('users.dialogs.suspendUntilRequired')
              : t('users.dialogs.suspendUntilHelp')
          }
          error={untilError}
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'restrict'}
        onOpenChange={close}
        title={t('users.dialogs.restrictTitle', { name })}
        description={t('users.dialogs.restrictDescription')}
        confirmLabel={t('users.actions.restrict')}
        reason={{ required: true, help: t('users.dialogs.restrictReasonHelp') }}
        onConfirm={({ reason }) => restrict.run({ id: user.id, reason })}
      />

      <ConfirmDialog
        open={dialog === 'ban'}
        onOpenChange={close}
        title={t('users.dialogs.banTitle', { name })}
        description={t('users.dialogs.banDescription')}
        confirmLabel={t('users.actions.ban')}
        tone="danger"
        reason={{ required: true, help: t('users.dialogs.reasonHelp') }}
        onConfirm={({ reason }) => ban.run({ id: user.id, reason })}
      />

      <ConfirmDialog
        open={dialog === 'restore'}
        onOpenChange={close}
        title={t('users.dialogs.restoreTitle', { name })}
        description={t('users.dialogs.restoreDescription')}
        confirmLabel={t('users.actions.restore')}
        reason={{ required: false, help: t('users.dialogs.reasonHelp') }}
        onConfirm={({ reason }) => restore.run({ id: user.id, ...(reason ? { reason } : {}) })}
      />

      <ConfirmDialog
        open={dialog === 'verify'}
        onOpenChange={close}
        title={t('users.dialogs.verifyTitle', { name })}
        description={t('users.dialogs.verifyDescription')}
        confirmLabel={t('users.actions.verify')}
        onConfirm={() => verify.run({ id: user.id })}
      />

      <ConfirmDialog
        open={dialog === 'revoke'}
        onOpenChange={close}
        title={t('users.dialogs.revokeTitle', { name })}
        description={t('users.dialogs.revokeDescription')}
        confirmLabel={t('users.actions.revokeVerification')}
        tone="danger"
        onConfirm={() => revoke.run({ id: user.id })}
      />

      <ConfirmDialog
        open={dialog === 'role'}
        onOpenChange={close}
        title={t('users.dialogs.roleTitle', { name })}
        description={t('users.dialogs.roleDescription')}
        confirmLabel={t('users.actions.changeRole')}
        beforeConfirm={() => role !== user.role}
        onConfirm={() => changeRole.run({ id: user.id, role })}
      >
        {user.id === me.id ? (
          <p
            role="note"
            className="rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-sm text-warn"
          >
            {t('users.dialogs.roleSelfWarning')}
          </p>
        ) : null}
        <SelectField
          label={t('users.dialogs.roleLabel')}
          value={role}
          onChange={(e) => setRole(e.target.value as UserRole)}
          options={USER_ROLES.map((r) => ({ value: r, label: label('role', r) }))}
        />
      </ConfirmDialog>
    </>
  );
}
