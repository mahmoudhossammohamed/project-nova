import { z } from 'zod';
import { USER_ROLES } from '@nova/shared-contracts';
import { findSettingDefinition, validateSettingValue } from '../settings/definitions';
import {
  APPEAL_STATUSES,
  CASE_RESOLUTIONS,
  RULE_ACTIONS,
  RULE_APPLIES_TO,
  RULE_TYPES,
} from '../api/enums';

/**
 * Input validation shared by client forms (fast feedback) and server actions (authoritative).
 * Messages are catalogue keys (`validation.*`) translated at the edge; unknown text passes through.
 */

export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'validation.invalidId');

export const reasonSchema = z
  .string()
  .trim()
  .min(3, 'validation.reasonMin')
  .max(500, 'validation.reasonMax');

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'validation.tooLong')
    .optional()
    .transform((v) => (v ? v : undefined));

/** `<input type="datetime-local">` / ISO strings; must parse and lie in the future. */
export const futureDateSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'validation.invalidDate')
  .refine((v) => Date.parse(v) > Date.now(), 'validation.dateInFuture')
  .transform((v) => new Date(v).toISOString());

const optionalFutureDate = z
  .union([z.literal(''), futureDateSchema])
  .optional()
  .transform((v) => (v ? v : undefined));

// ───────────────────────────── Users ─────────────────────────────

export const suspendUserSchema = z.object({
  id: idSchema,
  reason: reasonSchema,
  until: optionalFutureDate,
});
export const banUserSchema = z.object({ id: idSchema, reason: reasonSchema });
export const restrictUserSchema = z.object({ id: idSchema, reason: reasonSchema });
export const restoreUserSchema = z.object({ id: idSchema, reason: optionalText(500) });
export const changeRoleSchema = z.object({ id: idSchema, role: z.enum(USER_ROLES) });
export const userIdOnlySchema = z.object({ id: idSchema });

// ───────────────────────────── Content ─────────────────────────────

export const removeVideoSchema = z.object({ id: idSchema, reason: reasonSchema });
export const idOnlySchema = z.object({ id: idSchema });
export const hashtagBlockSchema = z.object({ id: idSchema, isBlocked: z.boolean() });

const LOCALE_KEY = /^[a-z]{2}(?:-[A-Z]{2})?$/;

export const categoryFormSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, 'validation.slugMin')
    .max(60, 'validation.tooLong')
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'validation.slugFormat'),
  name: z.string().trim().min(1, 'validation.required').max(60, 'validation.tooLong'),
  description: z
    .string()
    .trim()
    .max(300, 'validation.tooLong')
    .optional()
    .transform((v) => (v ? v : null)),
  iconKey: z
    .string()
    .trim()
    .max(40, 'validation.tooLong')
    .regex(/^[A-Za-z0-9_-]*$/, 'validation.iconKeyFormat')
    .optional()
    .transform((v) => (v ? v : null)),
  sortOrder: z.coerce
    .number()
    .int('validation.integer')
    .min(0, 'validation.min0')
    .max(9999, 'validation.tooLarge'),
  isActive: z.boolean(),
  translations: z
    .record(
      z.string().regex(LOCALE_KEY, 'validation.invalidLocale'),
      z.object({
        name: z.string().trim().max(60, 'validation.tooLong').default(''),
        description: z.string().trim().max(300, 'validation.tooLong').default(''),
      }),
    )
    .default({})
    // Empty translation rows are dropped so the API never stores blank names.
    .transform((rec) =>
      Object.fromEntries(
        Object.entries(rec).filter(([, v]) => v.name !== '' || v.description !== ''),
      ),
    ),
});
export type CategoryFormValues = z.input<typeof categoryFormSchema>;
export type CategoryFormOutput = z.output<typeof categoryFormSchema>;

export const saveCategorySchema = z.object({
  id: idSchema.optional(),
  values: categoryFormSchema,
});

// ───────────────────────────── Moderation ─────────────────────────────

/** Returns an i18n key describing why a regex pattern is unacceptable, or `null` when it is fine. */
export function validateRegexPattern(pattern: string): string | null {
  if (pattern.length > 300) return 'validation.patternTooLong';
  try {
    new RegExp(pattern, 'u');
  } catch {
    return 'validation.invalidRegex';
  }
  // Nested unbounded quantifiers such as (a+)+ or (.*)* are the classic catastrophic-backtracking shape.
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/.test(pattern))
    return 'validation.regexUnsafe';
  return null;
}

export const ruleFormSchema = z
  .object({
    name: z.string().trim().min(2, 'validation.nameMin').max(80, 'validation.tooLong'),
    type: z.enum(RULE_TYPES),
    pattern: z.string().trim().min(1, 'validation.required').max(300, 'validation.patternTooLong'),
    appliesTo: z.array(z.enum(RULE_APPLIES_TO)).min(1, 'validation.selectAtLeastOne'),
    action: z.enum(RULE_ACTIONS),
    severity: z.coerce
      .number()
      .int('validation.integer')
      .min(1, 'validation.severityRange')
      .max(10, 'validation.severityRange'),
    isActive: z.boolean(),
  })
  .superRefine((rule, ctx) => {
    if (rule.type === 'REGEX') {
      const problem = validateRegexPattern(rule.pattern);
      if (problem) ctx.addIssue({ code: 'custom', path: ['pattern'], message: problem });
    } else if (rule.type === 'LINK_DOMAIN') {
      if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(rule.pattern)) {
        ctx.addIssue({ code: 'custom', path: ['pattern'], message: 'validation.domainFormat' });
      }
    }
  });
export type RuleFormValues = z.input<typeof ruleFormSchema>;
export type RuleFormOutput = z.output<typeof ruleFormSchema>;

export const saveRuleSchema = z.object({ id: idSchema.optional(), values: ruleFormSchema });
export const toggleRuleSchema = z.object({ id: idSchema, isActive: z.boolean() });

export const caseNoteSchema = z.object({
  id: idSchema,
  body: z.string().trim().min(1, 'validation.required').max(2000, 'validation.tooLong'),
});

export const resolveCaseSchema = z.object({
  id: idSchema,
  resolution: z.enum(CASE_RESOLUTIONS),
  note: z.string().trim().min(3, 'validation.noteMin').max(1000, 'validation.tooLong'),
  remove: z.boolean().default(false),
  suspendUntil: optionalFutureDate,
});

export const resolveAppealSchema = z.object({
  id: idSchema,
  status: z.enum(APPEAL_STATUSES).exclude(['PENDING']),
  note: z.string().trim().min(3, 'validation.noteMin').max(1000, 'validation.tooLong'),
});

export const approveVerificationSchema = z.object({ id: idSchema, note: optionalText(1000) });
export const rejectVerificationSchema = z.object({
  id: idSchema,
  note: z.string().trim().min(3, 'validation.noteMin').max(1000, 'validation.tooLong'),
});

// ───────────────────────────── Settings ─────────────────────────────

export const updateSettingSchema = z
  .object({
    key: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/, 'validation.invalidId'),
    value: z.unknown(),
  })
  .superRefine((input, ctx) => {
    const def = findSettingDefinition(input.key);
    if (!def) {
      ctx.addIssue({ code: 'custom', path: ['key'], message: 'validation.invalidId' });
      return;
    }
    const problem = validateSettingValue(def, input.value);
    if (problem) ctx.addIssue({ code: 'custom', path: ['value'], message: problem });
  });

// ───────────────────────────── Auth ─────────────────────────────

const blankToUndefined = (v: unknown) =>
  v === null || (typeof v === 'string' && v.trim() === '') ? undefined : v;

/** Authenticator code as typed (spaces allowed): six digits. */
export const mfaCodeSchema = z
  .string()
  .transform((v) => v.replace(/\s+/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'validation.mfaCode'));

export const recoveryCodeSchema = z
  .string()
  .trim()
  .min(1, 'validation.required')
  .max(40, 'validation.tooLong');

const optionalMfaCode = z.preprocess(blankToUndefined, mfaCodeSchema.optional());
const optionalRecoveryCode = z.preprocess(blankToUndefined, recoveryCodeSchema.optional());

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'validation.required').max(254, 'validation.tooLong'),
  password: z.string().min(1, 'validation.required').max(128, 'validation.tooLong'),
  mfaCode: optionalMfaCode,
  recoveryCode: optionalRecoveryCode,
});

// ───────────────────────────── Account security (MFA) ─────────────────────────────

export const mfaEnableSchema = z.object({ code: mfaCodeSchema });

/** Password plus one second factor: needed to turn MFA off or replace the recovery codes. */
export const mfaReauthSchema = z
  .object({
    password: z.string().min(1, 'validation.required').max(1024, 'validation.tooLong'),
    mfaCode: optionalMfaCode,
    recoveryCode: optionalRecoveryCode,
  })
  .refine((v) => v.mfaCode !== undefined || v.recoveryCode !== undefined, {
    path: ['mfaCode'],
    message: 'validation.required',
  });
