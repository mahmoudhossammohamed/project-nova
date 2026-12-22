import type { UserRole } from '@nova/shared-contracts';
import type { z } from 'zod';
import type { ApiClient } from './client';
import type { AppealStatus, CaseResolution, RuleAction, RuleType } from './enums';
import { seg, type Query } from './query';
import {
  activityItemSchema,
  adminCategorySchema,
  adminCommentSchema,
  adminHashtagSchema,
  adminUserDetailSchema,
  adminUserRowSchema,
  adminVideoSchema,
  appealSchema,
  auditLogSchema,
  contentAnalyticsSchema,
  dashboardOverviewSchema,
  growthSchema,
  mfaRecoveryCodesSchema,
  mfaSetupSchema,
  mfaStatusSchema,
  moderationActionSchema,
  moderationCaseDetailSchema,
  moderationCaseRowSchema,
  moderationRuleSchema,
  moderationStatsSchema,
  pageOf,
  processingStatsSchema,
  retentionSchema,
  settingSchema,
  settingsListSchema,
  storageStatsSchema,
  verificationRequestSchema,
} from './schemas';

export interface CategoryInput {
  slug: string;
  name: string;
  description?: string | null;
  iconKey?: string | null;
  sortOrder?: number;
  isActive?: boolean;
  translations?: Record<string, { name?: string; description?: string }>;
}

export interface RuleInput {
  name: string;
  type: RuleType;
  pattern: string;
  appliesTo: string[];
  action: RuleAction;
  severity: number;
  isActive: boolean;
}

/** Re-authentication body of `POST /auth/mfa/disable` and `/auth/mfa/recovery-codes`. */
export interface MfaReauthInput {
  password: string;
  mfaCode?: string;
  recoveryCode?: string;
}

export interface CaseResolveInput {
  resolution: CaseResolution;
  note: string;
  remove?: boolean;
  suspendUntil?: string;
}

function settingKey(key: string): string {
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(key)) throw new RangeError('Invalid setting key');
  return encodeURIComponent(key);
}

const getPage = <S extends z.ZodType>(client: ApiClient, path: string, item: S, query?: Query) =>
  client.request({ path, query, schema: pageOf(item) });

/**
 * One function per `/api/v1/admin/*` endpoint (docs/api/API_CONTRACT.md §3.13). Request bodies are
 * exactly the shapes in the contract: the API rejects unknown properties.
 */
export function createAdminApi(client: ApiClient) {
  return {
    dashboard: {
      overview: () =>
        client.request({ path: '/admin/dashboard/overview', schema: dashboardOverviewSchema }),
    },
    analytics: {
      growth: (q: { from: string; to: string; interval: 'day' | 'week' }) =>
        client.request({ path: '/admin/analytics/growth', query: q, schema: growthSchema }),
      content: (q: { from?: string; to?: string } = {}) =>
        client.request({
          path: '/admin/analytics/content',
          query: q,
          schema: contentAnalyticsSchema,
        }),
      retention: () =>
        client.request({ path: '/admin/analytics/retention', schema: retentionSchema }),
      moderation: (q: { from?: string; to?: string } = {}) =>
        client.request({
          path: '/admin/analytics/moderation',
          query: q,
          schema: moderationStatsSchema,
        }),
      storage: () =>
        client.request({ path: '/admin/analytics/storage', schema: storageStatsSchema }),
      processing: () =>
        client.request({ path: '/admin/analytics/processing', schema: processingStatsSchema }),
    },
    users: {
      list: (q: Query) => getPage(client, '/admin/users', adminUserRowSchema, q),
      get: (id: string) =>
        client.request({ path: `/admin/users/${seg(id)}`, schema: adminUserDetailSchema }),
      activity: (id: string, q: Query) =>
        getPage(client, `/admin/users/${seg(id)}/activity`, activityItemSchema, q),
      suspend: (id: string, body: { reason: string; until?: string }) =>
        client.request({ method: 'POST', path: `/admin/users/${seg(id)}/suspend`, body }),
      ban: (id: string, body: { reason: string }) =>
        client.request({ method: 'POST', path: `/admin/users/${seg(id)}/ban`, body }),
      restrict: (id: string, body: { reason: string }) =>
        client.request({ method: 'POST', path: `/admin/users/${seg(id)}/restrict`, body }),
      restore: (id: string, body: { reason?: string }) =>
        client.request({ method: 'POST', path: `/admin/users/${seg(id)}/restore`, body }),
      changeRole: (id: string, body: { role: UserRole }) =>
        client.request({ method: 'PATCH', path: `/admin/users/${seg(id)}/role`, body }),
      verify: (id: string) =>
        client.request({ method: 'POST', path: `/admin/users/${seg(id)}/verify` }),
      revokeVerification: (id: string) =>
        client.request({ method: 'POST', path: `/admin/users/${seg(id)}/revoke-verification` }),
    },
    videos: {
      list: (q: Query) => getPage(client, '/admin/videos', adminVideoSchema, q),
      get: (id: string) =>
        client.request({ path: `/admin/videos/${seg(id)}`, schema: adminVideoSchema }),
      remove: (id: string, body: { reason: string }) =>
        client.request({ method: 'POST', path: `/admin/videos/${seg(id)}/remove`, body }),
      restore: (id: string) =>
        client.request({ method: 'POST', path: `/admin/videos/${seg(id)}/restore` }),
      reprocess: (id: string) =>
        client.request({ method: 'POST', path: `/admin/videos/${seg(id)}/reprocess` }),
    },
    comments: {
      list: (q: Query) => getPage(client, '/admin/comments', adminCommentSchema, q),
      remove: (id: string) =>
        client.request({ method: 'POST', path: `/admin/comments/${seg(id)}/remove` }),
      restore: (id: string) =>
        client.request({ method: 'POST', path: `/admin/comments/${seg(id)}/restore` }),
    },
    categories: {
      list: (q: Query) => getPage(client, '/admin/categories', adminCategorySchema, q),
      create: (body: CategoryInput) =>
        client.request({
          method: 'POST',
          path: '/admin/categories',
          body,
          schema: adminCategorySchema,
        }),
      update: (id: string, body: Partial<CategoryInput>) =>
        client.request({
          method: 'PATCH',
          path: `/admin/categories/${seg(id)}`,
          body,
          schema: adminCategorySchema,
        }),
      remove: (id: string) =>
        client.request({ method: 'DELETE', path: `/admin/categories/${seg(id)}` }),
    },
    hashtags: {
      list: (q: Query) => getPage(client, '/admin/hashtags', adminHashtagSchema, q),
      setBlocked: (id: string, isBlocked: boolean) =>
        client.request({
          method: 'PATCH',
          path: `/admin/hashtags/${seg(id)}`,
          body: { isBlocked },
        }),
    },
    moderation: {
      cases: (q: Query) => getPage(client, '/admin/moderation/cases', moderationCaseRowSchema, q),
      caseDetail: (id: string) =>
        client.request({
          path: `/admin/moderation/cases/${seg(id)}`,
          schema: moderationCaseDetailSchema,
        }),
      assignCase: (id: string) =>
        client.request({
          method: 'POST',
          path: `/admin/moderation/cases/${seg(id)}/assign`,
          body: {},
        }),
      addNote: (id: string, body: { body: string }) =>
        client.request({ method: 'POST', path: `/admin/moderation/cases/${seg(id)}/notes`, body }),
      resolveCase: (id: string, body: CaseResolveInput) =>
        client.request({
          method: 'POST',
          path: `/admin/moderation/cases/${seg(id)}/resolve`,
          body,
        }),
      actions: (q: Query) =>
        getPage(client, '/admin/moderation/actions', moderationActionSchema, q),
      rules: (q: Query) => getPage(client, '/admin/moderation/rules', moderationRuleSchema, q),
      createRule: (body: RuleInput) =>
        client.request({
          method: 'POST',
          path: '/admin/moderation/rules',
          body,
          schema: moderationRuleSchema,
        }),
      updateRule: (id: string, body: Partial<RuleInput>) =>
        client.request({
          method: 'PATCH',
          path: `/admin/moderation/rules/${seg(id)}`,
          body,
          schema: moderationRuleSchema,
        }),
      deleteRule: (id: string) =>
        client.request({ method: 'DELETE', path: `/admin/moderation/rules/${seg(id)}` }),
      appeals: (q: Query) => getPage(client, '/admin/moderation/appeals', appealSchema, q),
      resolveAppeal: (
        id: string,
        body: { status: Exclude<AppealStatus, 'PENDING'>; note: string },
      ) =>
        client.request({
          method: 'POST',
          path: `/admin/moderation/appeals/${seg(id)}/resolve`,
          body,
        }),
    },
    verification: {
      list: (q: Query) =>
        getPage(client, '/admin/verification-requests', verificationRequestSchema, q),
      approve: (id: string, body: { note?: string }) =>
        client.request({
          method: 'POST',
          path: `/admin/verification-requests/${seg(id)}/approve`,
          body,
        }),
      reject: (id: string, body: { note: string }) =>
        client.request({
          method: 'POST',
          path: `/admin/verification-requests/${seg(id)}/reject`,
          body,
        }),
    },
    audit: {
      list: (q: Query) => getPage(client, '/admin/audit-logs', auditLogSchema, q),
    },
    /** `/auth/mfa*`: the signed-in staff user's own second factor (no admin permission needed). */
    mfa: {
      status: () => client.request({ path: '/auth/mfa', schema: mfaStatusSchema }),
      setup: () =>
        client.request({ method: 'POST', path: '/auth/mfa/setup', schema: mfaSetupSchema }),
      enable: (body: { code: string }) =>
        client.request({
          method: 'POST',
          path: '/auth/mfa/enable',
          body,
          schema: mfaRecoveryCodesSchema,
        }),
      disable: (body: MfaReauthInput) =>
        client.request({ method: 'POST', path: '/auth/mfa/disable', body }),
      regenerateRecoveryCodes: (body: MfaReauthInput) =>
        client.request({
          method: 'POST',
          path: '/auth/mfa/recovery-codes',
          body,
          schema: mfaRecoveryCodesSchema,
        }),
    },
    settings: {
      list: () => client.request({ path: '/admin/settings', schema: settingsListSchema }),
      update: (key: string, value: unknown) =>
        client.request({
          method: 'PUT',
          path: `/admin/settings/${settingKey(key)}`,
          body: { value },
          schema: settingSchema,
        }),
    },
  };
}

export type AdminApi = ReturnType<typeof createAdminApi>;
