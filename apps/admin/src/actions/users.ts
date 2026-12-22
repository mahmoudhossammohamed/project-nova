'use server';

import { Permission } from '@nova/shared-contracts';
import type { ActionResult } from '@/lib/actions/types';
import { runAction } from '@/lib/actions/run-action';
import {
  banUserSchema,
  changeRoleSchema,
  restoreUserSchema,
  restrictUserSchema,
  suspendUserSchema,
  userIdOnlySchema,
} from '@/lib/validation/schemas';

export async function suspendUserAction(input: {
  id: string;
  reason: string;
  until?: string;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.USERS_SUSPEND,
    schema: suspendUserSchema,
    input,
    // Moderators may only suspend temporarily (contract §7); the API enforces it as well.
    check: ({ until }, session) =>
      session.user.role === 'MODERATOR' && !until
        ? { until: 'validation.untilRequired' }
        : undefined,
    handler: async ({ id, reason, until }, { api }) => {
      await api.users.suspend(id, { reason, ...(until ? { until } : {}) });
    },
  });
}

export async function restrictUserAction(input: {
  id: string;
  reason: string;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.USERS_SUSPEND,
    schema: restrictUserSchema,
    input,
    handler: async ({ id, reason }, { api }) => {
      await api.users.restrict(id, { reason });
    },
  });
}

export async function banUserAction(input: { id: string; reason: string }): Promise<ActionResult> {
  return runAction({
    permission: Permission.USERS_BAN,
    schema: banUserSchema,
    input,
    handler: async ({ id, reason }, { api }) => {
      await api.users.ban(id, { reason });
    },
  });
}

export async function restoreUserAction(input: {
  id: string;
  reason?: string;
}): Promise<ActionResult> {
  return runAction({
    permission: [Permission.USERS_SUSPEND, Permission.USERS_BAN],
    schema: restoreUserSchema,
    input,
    handler: async ({ id, reason }, { api }) => {
      await api.users.restore(id, reason ? { reason } : {});
    },
  });
}

export async function verifyUserAction(input: { id: string }): Promise<ActionResult> {
  return runAction({
    permission: Permission.VERIFICATION_REVIEW,
    schema: userIdOnlySchema,
    input,
    handler: async ({ id }, { api }) => {
      await api.users.verify(id);
    },
  });
}

export async function revokeVerificationAction(input: { id: string }): Promise<ActionResult> {
  return runAction({
    permission: Permission.VERIFICATION_REVIEW,
    schema: userIdOnlySchema,
    input,
    handler: async ({ id }, { api }) => {
      await api.users.revokeVerification(id);
    },
  });
}

export async function changeUserRoleAction(input: {
  id: string;
  role: string;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.USERS_ROLE,
    schema: changeRoleSchema,
    input,
    handler: async ({ id, role }, { api }) => {
      await api.users.changeRole(id, { role });
    },
  });
}
