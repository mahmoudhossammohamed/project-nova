import { z } from 'zod';
import { USER_ROLES } from '@nova/shared-contracts';
import {
  ACCOUNT_TYPES,
  APPEAL_STATUSES,
  CASE_RESOLUTIONS,
  CASE_STATUSES,
  FLAG_SOURCES,
  MEDIA_PURPOSES,
  MODERATION_ACTION_TYPES,
  MODERATION_STATUSES,
  PROCESSING_STATUSES,
  REPORT_REASONS,
  REPORT_TARGET_TYPES,
  RULE_ACTIONS,
  RULE_TYPES,
  USER_STATUSES,
  VERIFICATION_STATUSES,
  VISIBILITIES,
} from './enums';

/**
 * Runtime schemas + inferred types for every `/api/v1` response the dashboard consumes.
 * They follow docs/api/API_CONTRACT.md §2/§3.13 and docs/api/ADMIN_API_VIEWS.md. Unknown keys are
 * stripped; optional/nullable fields are normalised to `null` so UI code has one "empty" value.
 */

const nullable = <T extends z.ZodType>(schema: T) =>
  schema.nullish().transform((v): z.output<T> | null => v ?? null);
const count = z.coerce.number().default(0);
const iso = z.string();
const metadata = z
  .record(z.string(), z.unknown())
  .nullish()
  .transform((v) => v ?? {});

export const userRoleSchema = z.enum(USER_ROLES);
export const userStatusSchema = z.enum(USER_STATUSES);
export const accountTypeSchema = z.enum(ACCOUNT_TYPES);
export const visibilitySchema = z.enum(VISIBILITIES);
export const processingStatusSchema = z.enum(PROCESSING_STATUSES);
export const moderationStatusSchema = z.enum(MODERATION_STATUSES);
export const reportTargetTypeSchema = z.enum(REPORT_TARGET_TYPES);
export const reportReasonSchema = z.enum(REPORT_REASONS);
export const caseStatusSchema = z.enum(CASE_STATUSES);
export const caseResolutionSchema = z.enum(CASE_RESOLUTIONS);

// ───────────────────────────── Generic ─────────────────────────────

export function pageOf<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    page: z.coerce.number(),
    pageSize: z.coerce.number(),
    total: z.coerce.number(),
    totalPages: z.coerce.number(),
  });
}
export type AdminPage<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export const userMiniSchema = z.object({
  id: z.string(),
  username: z.string(),
  displayName: nullable(z.string()),
  avatarUrl: nullable(z.string()),
  isVerified: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
});
export type UserMini = z.infer<typeof userMiniSchema>;

// ───────────────────────────── Auth ─────────────────────────────

export const authTokensSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresIn: z.coerce.number().positive(),
  tokenType: z.string().optional(),
});
export type AuthTokens = z.infer<typeof authTokensSchema>;

export const meViewSchema = z.object({
  id: z.string(),
  email: z.string(),
  username: z.string(),
  role: userRoleSchema,
  status: userStatusSchema,
  profile: z
    .object({ displayName: nullable(z.string()) })
    .nullish()
    .transform((v) => v ?? { displayName: null }),
  phoneVerified: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  phoneMasked: nullable(z.string()),
  mfaEnabled: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  accountType: accountTypeSchema.nullish().transform((v) => v ?? 'PERSONAL'),
});
export type MeView = z.infer<typeof meViewSchema>;

export const authResponseSchema = z.object({ user: meViewSchema, tokens: authTokensSchema });
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const mfaStatusSchema = z.object({
  enabled: z.boolean(),
  recoveryCodesRemaining: count,
});
export type MfaStatus = z.infer<typeof mfaStatusSchema>;

export const mfaSetupSchema = z.object({
  secret: z.string().min(1),
  otpauthUri: z.string().min(1),
  issuer: z.string(),
  accountName: z.string(),
});
export type MfaSetup = z.infer<typeof mfaSetupSchema>;

export const mfaRecoveryCodesSchema = z.object({ recoveryCodes: z.array(z.string()) });

// ───────────────────────────── Moderation building blocks ─────────────────────────────

export const moderationActionSchema = z.object({
  id: z.string(),
  caseId: nullable(z.string()),
  moderator: userMiniSchema,
  action: z.enum(MODERATION_ACTION_TYPES),
  targetType: nullable(reportTargetTypeSchema),
  targetId: nullable(z.string()),
  targetUser: nullable(userMiniSchema),
  reason: nullable(z.string()),
  metadata,
  createdAt: iso,
});
export type ModerationActionView = z.infer<typeof moderationActionSchema>;

export const reportSchema = z.object({
  id: z.string(),
  caseId: nullable(z.string()),
  reporter: userMiniSchema,
  targetType: nullable(reportTargetTypeSchema),
  targetId: nullable(z.string()),
  reason: reportReasonSchema,
  details: nullable(z.string()),
  createdAt: iso,
});
export type ReportView = z.infer<typeof reportSchema>;

// ───────────────────────────── Users ─────────────────────────────

export const adminUserRowSchema = z.object({
  id: z.string(),
  username: z.string(),
  displayName: nullable(z.string()),
  email: z.string(),
  avatarUrl: nullable(z.string()),
  role: userRoleSchema,
  status: userStatusSchema,
  isVerified: z.boolean(),
  emailVerified: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  followersCount: count,
  videosCount: count,
  lastActiveAt: nullable(iso),
  createdAt: iso,
});
export type AdminUserRow = z.infer<typeof adminUserRowSchema>;

export const verificationRequestSchema = z.object({
  id: z.string(),
  user: userMiniSchema,
  status: z.enum(VERIFICATION_STATUSES),
  category: nullable(z.string()),
  submittedInfo: z
    .object({
      fullName: nullable(z.string()),
      statement: nullable(z.string()),
      links: z
        .array(z.string())
        .nullish()
        .transform((v) => v ?? []),
      documents: z
        .array(
          z.object({
            url: z.string(),
            name: nullable(z.string()),
            mimeType: nullable(z.string()),
          }),
        )
        .nullish()
        .transform((v) => v ?? []),
    })
    .nullish()
    .transform((v) => v ?? { fullName: null, statement: null, links: [], documents: [] }),
  reviewer: nullable(userMiniSchema),
  reviewNote: nullable(z.string()),
  createdAt: iso,
  reviewedAt: nullable(iso),
  isAppeal: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  appealOfId: nullable(z.string()),
  appealStatement: nullable(z.string()),
  expiresAt: nullable(iso),
  evidencePurgedAt: nullable(iso),
});
export type VerificationRequestView = z.infer<typeof verificationRequestSchema>;

export const adminUserDetailSchema = adminUserRowSchema.extend({
  statusReason: nullable(z.string()),
  suspendedUntil: nullable(iso),
  isPrivate: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  verifiedAt: nullable(iso),
  deletionScheduledAt: nullable(iso),
  // Not yet part of every API build; shown only when present.
  phoneVerified: z
    .boolean()
    .nullish()
    .transform((v) => v ?? null),
  mfaEnabled: z
    .boolean()
    .nullish()
    .transform((v) => v ?? null),
  accountType: nullable(accountTypeSchema),
  profile: z
    .object({
      bio: nullable(z.string()),
      location: nullable(z.string()),
      website: nullable(z.string()),
      professionalTitle: nullable(z.string()),
    })
    .nullish()
    .transform((v) => v ?? { bio: null, location: null, website: null, professionalTitle: null }),
  counts: z.object({
    followers: count,
    following: count,
    videos: count,
    comments: count,
    likesReceived: count,
    reportsFiled: count,
    reportsAgainst: count,
    openReports: count,
  }),
  recentActions: z
    .array(moderationActionSchema)
    .nullish()
    .transform((v) => v ?? []),
  openReports: z
    .array(reportSchema)
    .nullish()
    .transform((v) => v ?? []),
  verification: nullable(verificationRequestSchema),
});
export type AdminUserDetail = z.infer<typeof adminUserDetailSchema>;

export const activityItemSchema = z.object({
  id: z.string(),
  type: z.string(),
  action: z.string(),
  summary: nullable(z.string()),
  entityType: nullable(z.string()),
  entityId: nullable(z.string()),
  metadata,
  createdAt: iso,
});
export type ActivityItem = z.infer<typeof activityItemSchema>;

// ───────────────────────────── Content ─────────────────────────────

export const categoryMiniSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
});

export const adminVideoSchema = z.object({
  id: z.string(),
  author: userMiniSchema,
  caption: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  description: nullable(z.string()),
  hashtags: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  category: nullable(categoryMiniSchema),
  visibility: visibilitySchema,
  allowComments: z
    .boolean()
    .nullish()
    .transform((v) => v ?? true),
  sound: nullable(
    z.object({
      title: nullable(z.string()),
      artist: nullable(z.string()),
      isOriginal: z
        .boolean()
        .nullish()
        .transform((v) => v ?? true),
    }),
  ),
  playback: z
    .object({
      hlsUrl: nullable(z.string()),
      mp4Url: nullable(z.string()),
      thumbnailUrl: nullable(z.string()),
      durationMs: nullable(z.coerce.number()),
      width: nullable(z.coerce.number()),
      height: nullable(z.coerce.number()),
      aspectRatio: nullable(z.coerce.number()),
    })
    .nullish()
    .transform(
      (v) =>
        v ?? {
          hlsUrl: null,
          mp4Url: null,
          thumbnailUrl: null,
          durationMs: null,
          width: null,
          height: null,
          aspectRatio: null,
        },
    ),
  stats: z
    .object({
      views: count,
      likes: count,
      comments: count,
      shares: count,
      saves: count,
    })
    .nullish()
    .transform((v) => v ?? { views: 0, likes: 0, comments: 0, shares: 0, saves: 0 }),
  isPublished: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  publishedAt: nullable(iso),
  createdAt: iso,
  updatedAt: nullable(iso),
  deletedAt: nullable(iso),
  processingStatus: processingStatusSchema,
  processingError: nullable(z.string()),
  moderationStatus: moderationStatusSchema,
  moderationReason: nullable(z.string()),
  sizeBytes: nullable(z.coerce.number()),
  mimeType: nullable(z.string()),
  publishRequested: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  renditions: z
    .array(
      z.object({
        name: z.string(),
        width: nullable(z.coerce.number()),
        height: nullable(z.coerce.number()),
        bitrateKbps: nullable(z.coerce.number()),
        sizeBytes: nullable(z.coerce.number()),
      }),
    )
    .nullish()
    .transform((v) => v ?? []),
});
export type AdminVideo = z.infer<typeof adminVideoSchema>;

export const adminCommentSchema = z.object({
  id: z.string(),
  videoId: z.string(),
  videoCaption: nullable(z.string()),
  author: userMiniSchema,
  parentId: nullable(z.string()),
  body: z.string(),
  likesCount: count,
  repliesCount: count,
  moderationStatus: moderationStatusSchema,
  deletedAt: nullable(iso),
  createdAt: iso,
});
export type AdminComment = z.infer<typeof adminCommentSchema>;

const translationsSchema = z
  .record(
    z.string(),
    z.object({
      name: z
        .string()
        .nullish()
        .transform((v) => v ?? ''),
      description: z
        .string()
        .nullish()
        .transform((v) => v ?? ''),
    }),
  )
  .nullish()
  .transform((v) => v ?? {});

export const adminCategorySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: nullable(z.string()),
  iconKey: nullable(z.string()),
  sortOrder: count,
  isActive: z.boolean(),
  translations: translationsSchema,
  videosCount: count,
  createdAt: iso,
  updatedAt: nullable(iso),
});
export type AdminCategory = z.infer<typeof adminCategorySchema>;

export const adminHashtagSchema = z.object({
  id: z.string(),
  tag: z.string(),
  videosCount: count,
  isBlocked: z.boolean(),
  createdAt: iso,
});
export type AdminHashtag = z.infer<typeof adminHashtagSchema>;

// ───────────────────────────── Moderation ─────────────────────────────

export const caseTargetSchema = z.object({
  type: reportTargetTypeSchema,
  id: z.string(),
  exists: z
    .boolean()
    .nullish()
    .transform((v) => v ?? true),
  status: nullable(z.string()),
  title: nullable(z.string()),
  excerpt: nullable(z.string()),
  thumbnailUrl: nullable(z.string()),
  author: nullable(userMiniSchema),
});
export type CaseTarget = z.infer<typeof caseTargetSchema>;

export const moderationCaseRowSchema = z.object({
  id: z.string(),
  targetType: reportTargetTypeSchema,
  targetId: z.string(),
  targetUser: nullable(userMiniSchema),
  status: caseStatusSchema,
  priority: count,
  reportsCount: count,
  flagsCount: count,
  assignee: nullable(userMiniSchema),
  resolution: nullable(caseResolutionSchema),
  resolvedAt: nullable(iso),
  createdAt: iso,
  updatedAt: nullable(iso),
  preview: nullable(caseTargetSchema),
});
export type ModerationCaseRow = z.infer<typeof moderationCaseRowSchema>;

export const autoFlagSchema = z.object({
  id: z.string(),
  source: z.enum(FLAG_SOURCES),
  rule: nullable(z.object({ id: z.string(), name: z.string() })),
  provider: nullable(z.string()),
  labels: z
    .array(z.object({ label: z.string(), score: nullable(z.coerce.number()) }))
    .nullish()
    .transform((v) => v ?? []),
  excerpt: nullable(z.string()),
  createdAt: iso,
});
export type AutoFlagView = z.infer<typeof autoFlagSchema>;

export const moderationNoteSchema = z.object({
  id: z.string(),
  author: userMiniSchema,
  body: z.string(),
  createdAt: iso,
});
export type ModerationNoteView = z.infer<typeof moderationNoteSchema>;

export const moderationCaseDetailSchema = moderationCaseRowSchema.extend({
  resolutionNote: nullable(z.string()),
  resolvedBy: nullable(userMiniSchema),
  target: nullable(caseTargetSchema),
  reports: z
    .array(reportSchema)
    .nullish()
    .transform((v) => v ?? []),
  flags: z
    .array(autoFlagSchema)
    .nullish()
    .transform((v) => v ?? []),
  notes: z
    .array(moderationNoteSchema)
    .nullish()
    .transform((v) => v ?? []),
  actions: z
    .array(moderationActionSchema)
    .nullish()
    .transform((v) => v ?? []),
});
export type ModerationCaseDetail = z.infer<typeof moderationCaseDetailSchema>;

export const moderationRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(RULE_TYPES),
  pattern: z.string(),
  appliesTo: z.array(z.string()),
  action: z.enum(RULE_ACTIONS),
  severity: count,
  isActive: z.boolean(),
  createdBy: nullable(userMiniSchema),
  createdAt: iso,
  updatedAt: nullable(iso),
});
export type ModerationRuleView = z.infer<typeof moderationRuleSchema>;

export const appealSchema = z.object({
  id: z.string(),
  user: userMiniSchema,
  action: moderationActionSchema,
  message: z.string(),
  status: z.enum(APPEAL_STATUSES),
  reviewer: nullable(userMiniSchema),
  reviewNote: nullable(z.string()),
  createdAt: iso,
  resolvedAt: nullable(iso),
});
export type AppealView = z.infer<typeof appealSchema>;

// ───────────────────────────── Audit & settings ─────────────────────────────

export const auditLogSchema = z.object({
  id: z.string(),
  actor: nullable(userMiniSchema),
  actorRole: nullable(userRoleSchema),
  action: z.string(),
  entityType: nullable(z.string()),
  entityId: nullable(z.string()),
  metadata,
  ipAddress: nullable(z.string()),
  userAgent: nullable(z.string()),
  createdAt: iso,
});
export type AuditLogView = z.infer<typeof auditLogSchema>;

export const settingSchema = z.object({
  key: z.string(),
  value: z.unknown(),
  updatedAt: nullable(iso),
  updatedBy: nullable(userMiniSchema),
});
export type AdminSetting = z.infer<typeof settingSchema>;

/** Accepts a bare array, `{ items }` or `{ settings }` envelope. */
export const settingsListSchema = z
  .union([
    z.array(settingSchema),
    z.object({ items: z.array(settingSchema) }).transform((v) => v.items),
    z.object({ settings: z.array(settingSchema) }).transform((v) => v.settings),
  ])
  .transform((v) => v as AdminSetting[]);

// ───────────────────────────── Analytics ─────────────────────────────

export const dashboardOverviewSchema = z.object({
  totalUsers: count,
  activeUsers: z.object({ d1: count, d7: count, d30: count }),
  newUsers: z.object({ today: count, d7: count, d30: count }),
  totalVideos: count,
  readyVideos: count,
  totalViews: count,
  totalLikes: count,
  totalComments: count,
  openReports: count,
  openCases: count,
  pendingReview: count,
  processingFailures: count,
  storageBytes: count,
});
export type DashboardOverview = z.infer<typeof dashboardOverviewSchema>;

export const growthPointSchema = z.object({
  date: iso,
  newUsers: count,
  newVideos: count,
  activeUsers: count,
  views: count,
});
export type GrowthPoint = z.infer<typeof growthPointSchema>;
export const growthSchema = z.array(growthPointSchema);

export const contentAnalyticsSchema = z.object({
  series: z
    .array(
      z.object({
        date: iso,
        views: count,
        likes: count,
        comments: count,
        shares: count,
      }),
    )
    .nullish()
    .transform((v) => v ?? []),
  topVideos: z.array(
    z.object({
      id: z.string(),
      caption: z
        .string()
        .nullish()
        .transform((v) => v ?? ''),
      author: nullable(userMiniSchema),
      thumbnailUrl: nullable(z.string()),
      views: count,
      likes: count,
      comments: count,
      shares: count,
    }),
  ),
  topCategories: z.array(
    z.object({
      id: nullable(z.string()),
      slug: nullable(z.string()),
      name: z.string(),
      videos: count,
      views: count,
      likes: count,
    }),
  ),
});
export type ContentAnalytics = z.infer<typeof contentAnalyticsSchema>;

export const retentionSchema = z.object({
  cohorts: z.array(
    z.object({
      cohortDate: iso,
      size: count,
      d1: nullable(z.coerce.number()),
      d7: nullable(z.coerce.number()),
      d30: nullable(z.coerce.number()),
    }),
  ),
});
export type RetentionAnalytics = z.infer<typeof retentionSchema>;

export const moderationStatsSchema = z.object({
  openReports: count,
  pendingAppeals: count,
  averageResolutionHours: nullable(z.coerce.number()),
  casesByStatus: z.array(z.object({ status: caseStatusSchema, count })),
  openCasesByPriority: z.array(z.object({ priority: z.coerce.number(), count })),
  reportsByReason: z.array(z.object({ reason: reportReasonSchema, count })),
  resolutions: z.array(z.object({ resolution: caseResolutionSchema, count })),
});
export type ModerationStats = z.infer<typeof moderationStatsSchema>;

export const storageStatsSchema = z.object({
  totalBytes: count,
  byPurpose: z.array(z.object({ purpose: z.enum(MEDIA_PURPOSES), bytes: count, files: count })),
});
export type StorageStats = z.infer<typeof storageStatsSchema>;

export const processingStatsSchema = z.object({
  byStatus: z.array(z.object({ status: processingStatusSchema, count })),
  averageDurationSeconds: nullable(z.coerce.number()),
  failuresLast24h: count,
  recentFailures: z.array(
    z.object({
      videoId: z.string(),
      caption: z
        .string()
        .nullish()
        .transform((v) => v ?? ''),
      author: nullable(userMiniSchema),
      error: nullable(z.string()),
      failedAt: iso,
    }),
  ),
});
export type ProcessingStats = z.infer<typeof processingStatsSchema>;
