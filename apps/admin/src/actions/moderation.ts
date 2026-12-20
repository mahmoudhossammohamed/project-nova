'use server';

import { Permission } from '@nova/shared-contracts';
import type { ActionResult } from '@/lib/actions/types';
import { runAction } from '@/lib/actions/run-action';
import {
  approveVerificationSchema,
  caseNoteSchema,
  idOnlySchema,
  rejectVerificationSchema,
  resolveAppealSchema,
  resolveCaseSchema,
  saveRuleSchema,
  toggleRuleSchema,
} from '@/lib/validation/schemas';

export async function assignCaseToMeAction(input: { id: string }): Promise<ActionResult> {
  return runAction({
    permission: Permission.MODERATION_REVIEW,
    schema: idOnlySchema,
    input,
    handler: async ({ id }, { api }) => {
      await api.moderation.assignCase(id);
    },
  });
}

export async function addCaseNoteAction(input: {
  id: string;
  body: string;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.MODERATION_REVIEW,
    schema: caseNoteSchema,
    input,
    handler: async ({ id, body }, { api }) => {
      await api.moderation.addNote(id, { body });
    },
  });
}

export async function resolveCaseAction(input: {
  id: string;
  resolution: string;
  note: string;
  remove?: boolean;
  suspendUntil?: string;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.MODERATION_REVIEW,
    schema: resolveCaseSchema,
    input,
    handler: async ({ id, resolution, note, remove, suspendUntil }, { api }) => {
      await api.moderation.resolveCase(id, {
        resolution,
        note,
        ...(remove ? { remove: true } : {}),
        ...(suspendUntil ? { suspendUntil } : {}),
      });
    },
  });
}

export async function saveRuleAction(input: {
  id?: string;
  values: unknown;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.MODERATION_RULES,
    schema: saveRuleSchema,
    input,
    handler: async ({ id, values }, { api }) => {
      if (id) await api.moderation.updateRule(id, values);
      else await api.moderation.createRule(values);
    },
  });
}

export async function toggleRuleAction(input: {
  id: string;
  isActive: boolean;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.MODERATION_RULES,
    schema: toggleRuleSchema,
    input,
    handler: async ({ id, isActive }, { api }) => {
      await api.moderation.updateRule(id, { isActive });
    },
  });
}

export async function deleteRuleAction(input: { id: string }): Promise<ActionResult> {
  return runAction({
    permission: Permission.MODERATION_RULES,
    schema: idOnlySchema,
    input,
    handler: async ({ id }, { api }) => {
      await api.moderation.deleteRule(id);
    },
  });
}

export async function resolveAppealAction(input: {
  id: string;
  status: string;
  note: string;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.MODERATION_REVIEW,
    schema: resolveAppealSchema,
    input,
    handler: async ({ id, status, note }, { api }) => {
      await api.moderation.resolveAppeal(id, { status, note });
    },
  });
}

export async function approveVerificationAction(input: {
  id: string;
  note?: string;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.VERIFICATION_REVIEW,
    schema: approveVerificationSchema,
    input,
    handler: async ({ id, note }, { api }) => {
      await api.verification.approve(id, note ? { note } : {});
    },
  });
}

export async function rejectVerificationAction(input: {
  id: string;
  note: string;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.VERIFICATION_REVIEW,
    schema: rejectVerificationSchema,
    input,
    handler: async ({ id, note }, { api }) => {
      await api.verification.reject(id, { note });
    },
  });
}
