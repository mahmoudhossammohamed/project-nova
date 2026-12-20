import { ErrorCode } from '@nova/shared-contracts';
import { ApiException } from '../errors';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordRule = 'MIN_LENGTH' | 'MAX_LENGTH' | 'LETTER' | 'DIGIT' | 'SAME_AS_IDENTITY';

export interface PasswordIssue {
  rule: PasswordRule;
  message: string;
}

export interface PasswordPolicyContext {
  email?: string;
  username?: string;
}

/**
 * Contract policy: 8–128 characters with at least one letter and one digit (Unicode letters/digits,
 * so Arabic passwords work). Additionally a password must not simply equal the account's own
 * email, email local part or username.
 */
export function validatePasswordPolicy(
  password: string,
  context: PasswordPolicyContext = {},
): PasswordIssue[] {
  const issues: PasswordIssue[] = [];
  const length = Array.from(password).length;
  if (length < PASSWORD_MIN_LENGTH) {
    issues.push({
      rule: 'MIN_LENGTH',
      message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
    });
  }
  if (length > PASSWORD_MAX_LENGTH) {
    issues.push({
      rule: 'MAX_LENGTH',
      message: `Password must be at most ${PASSWORD_MAX_LENGTH} characters`,
    });
  }
  if (!/\p{L}/u.test(password)) {
    issues.push({ rule: 'LETTER', message: 'Password must contain at least one letter' });
  }
  if (!/\p{Nd}/u.test(password)) {
    issues.push({ rule: 'DIGIT', message: 'Password must contain at least one digit' });
  }
  const lowered = password.trim().toLowerCase();
  const identities = [context.email, context.email?.split('@')[0], context.username].filter(
    (value): value is string => !!value,
  );
  if (identities.some((identity) => identity.toLowerCase() === lowered)) {
    issues.push({
      rule: 'SAME_AS_IDENTITY',
      message: 'Password must not be the same as your email or username',
    });
  }
  return issues;
}

/** Throws `400 WEAK_PASSWORD` (`details: [{ field, message }]`) when the policy is violated. */
export function assertPasswordPolicy(
  password: string,
  context: PasswordPolicyContext = {},
  field = 'password',
): void {
  const issues = validatePasswordPolicy(password, context);
  if (issues.length === 0) return;
  throw ApiException.badRequest(
    'Password does not meet the requirements',
    ErrorCode.WEAK_PASSWORD,
    issues.map((issue) => ({ field, message: issue.message })),
  );
}
