'use server';

import { Permission } from '@nova/shared-contracts';
import type { ActionResult } from '@/lib/actions/types';
import { runAction } from '@/lib/actions/run-action';
import {
  hashtagBlockSchema,
  idOnlySchema,
  removeVideoSchema,
  saveCategorySchema,
} from '@/lib/validation/schemas';

export async function removeVideoAction(input: {
  id: string;
  reason: string;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.CONTENT_REMOVE,
    schema: removeVideoSchema,
    input,
    handler: async ({ id, reason }, { api }) => {
      await api.videos.remove(id, { reason });
    },
  });
}

export async function restoreVideoAction(input: { id: string }): Promise<ActionResult> {
  return runAction({
    permission: Permission.CONTENT_REMOVE,
    schema: idOnlySchema,
    input,
    handler: async ({ id }, { api }) => {
      await api.videos.restore(id);
    },
  });
}

export async function reprocessVideoAction(input: { id: string }): Promise<ActionResult> {
  return runAction({
    permission: Permission.CONTENT_REMOVE,
    schema: idOnlySchema,
    input,
    handler: async ({ id }, { api }) => {
      await api.videos.reprocess(id);
    },
  });
}

export async function removeCommentAction(input: { id: string }): Promise<ActionResult> {
  return runAction({
    permission: Permission.CONTENT_REMOVE,
    schema: idOnlySchema,
    input,
    handler: async ({ id }, { api }) => {
      await api.comments.remove(id);
    },
  });
}

export async function restoreCommentAction(input: { id: string }): Promise<ActionResult> {
  return runAction({
    permission: Permission.CONTENT_REMOVE,
    schema: idOnlySchema,
    input,
    handler: async ({ id }, { api }) => {
      await api.comments.restore(id);
    },
  });
}

/** `id` present → update, absent → create. `values` is the raw form payload, validated server-side. */
export async function saveCategoryAction(input: {
  id?: string;
  values: unknown;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.CATEGORIES_MANAGE,
    schema: saveCategorySchema,
    input,
    handler: async ({ id, values }, { api }) => {
      if (id) await api.categories.update(id, values);
      else await api.categories.create(values);
    },
  });
}

export async function deleteCategoryAction(input: { id: string }): Promise<ActionResult> {
  return runAction({
    permission: Permission.CATEGORIES_MANAGE,
    schema: idOnlySchema,
    input,
    handler: async ({ id }, { api }) => {
      await api.categories.remove(id);
    },
  });
}

export async function setHashtagBlockedAction(input: {
  id: string;
  isBlocked: boolean;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.CATEGORIES_MANAGE,
    schema: hashtagBlockSchema,
    input,
    handler: async ({ id, isBlocked }, { api }) => {
      await api.hashtags.setBlocked(id, isBlocked);
    },
  });
}
