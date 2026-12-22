// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { USER_STATUSES, MODERATION_ACTION_TYPES } from './enums';
import {
  adminUserDetailSchema,
  authResponseSchema,
  meViewSchema,
  mfaRecoveryCodesSchema,
  mfaSetupSchema,
  mfaStatusSchema,
  verificationRequestSchema,
} from './schemas';
import { authApiResponse } from '@/test/factories';
import {
  loginSchema,
  mfaEnableSchema,
  mfaReauthSchema,
  restrictUserSchema,
} from '@/lib/validation/schemas';

const me = {
  id: 'u1',
  email: 'staff@example.com',
  username: 'staff',
  role: 'SUPPORT',
  status: 'ACTIVE',
  profile: { displayName: 'Staff' },
};

describe('API view schemas for the security features', () => {
  it('knows the new statuses and the RESTRICT_USER moderation action', () => {
    expect(USER_STATUSES).toEqual(expect.arrayContaining(['PENDING_VERIFICATION', 'RESTRICTED']));
    expect(MODERATION_ACTION_TYPES).toContain('RESTRICT_USER');
  });

  it('parses the new MeView fields and defaults them for older API builds', () => {
    expect(
      meViewSchema.parse({
        ...me,
        phoneVerified: true,
        phoneMasked: '+20••••4567',
        mfaEnabled: true,
        accountType: 'CREATOR',
      }),
    ).toMatchObject({
      role: 'SUPPORT',
      phoneVerified: true,
      phoneMasked: '+20••••4567',
      mfaEnabled: true,
      accountType: 'CREATOR',
    });
    expect(meViewSchema.parse(me)).toMatchObject({
      phoneVerified: false,
      phoneMasked: null,
      mfaEnabled: false,
      accountType: 'PERSONAL',
    });
    expect(meViewSchema.safeParse({ ...me, status: 'RESTRICTED' }).success).toBe(true);
    expect(meViewSchema.safeParse({ ...me, accountType: 'ALIEN' }).success).toBe(false);
  });

  it('accepts a support login response', () => {
    expect(authResponseSchema.parse(authApiResponse('SUPPORT')).user.role).toBe('SUPPORT');
  });

  it('parses appeal, expiry and purge fields of verification requests', () => {
    const base = {
      id: 'v1',
      user: { id: 'u1', username: 'jane' },
      status: 'APPROVED',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    expect(verificationRequestSchema.parse(base)).toMatchObject({
      isAppeal: false,
      appealOfId: null,
      appealStatement: null,
      expiresAt: null,
      evidencePurgedAt: null,
    });
    expect(
      verificationRequestSchema.parse({
        ...base,
        isAppeal: true,
        appealOfId: 'v0',
        appealStatement: 'Here is more evidence',
        expiresAt: '2027-01-01T00:00:00.000Z',
        evidencePurgedAt: '2026-06-01T00:00:00.000Z',
      }),
    ).toMatchObject({
      isAppeal: true,
      appealOfId: 'v0',
      appealStatement: 'Here is more evidence',
      expiresAt: '2027-01-01T00:00:00.000Z',
      evidencePurgedAt: '2026-06-01T00:00:00.000Z',
    });
  });

  it('parses user details with a restricted status and optional security fields', () => {
    const detail = {
      id: 'u1',
      username: 'jane',
      email: 'jane@example.com',
      role: 'USER',
      status: 'RESTRICTED',
      isVerified: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      counts: {},
    };
    expect(adminUserDetailSchema.parse(detail)).toMatchObject({
      status: 'RESTRICTED',
      phoneVerified: null,
      mfaEnabled: null,
      accountType: null,
    });
    expect(
      adminUserDetailSchema.parse({
        ...detail,
        phoneVerified: true,
        mfaEnabled: false,
        accountType: 'BUSINESS',
      }),
    ).toMatchObject({ phoneVerified: true, mfaEnabled: false, accountType: 'BUSINESS' });
  });

  it('parses the MFA endpoints', () => {
    expect(mfaStatusSchema.parse({ enabled: true, recoveryCodesRemaining: 8 })).toEqual({
      enabled: true,
      recoveryCodesRemaining: 8,
    });
    expect(
      mfaSetupSchema.parse({
        secret: 'JBSWY3DPEHPK3PXP',
        otpauthUri: 'otpauth://totp/Nova:jane?secret=JBSWY3DPEHPK3PXP',
        issuer: 'Nova',
        accountName: 'jane',
      }).secret,
    ).toBe('JBSWY3DPEHPK3PXP');
    expect(mfaRecoveryCodesSchema.parse({ recoveryCodes: ['a', 'b'] }).recoveryCodes).toHaveLength(
      2,
    );
    expect(mfaSetupSchema.safeParse({ secret: '' }).success).toBe(false);
  });
});

describe('validation schemas for the security features', () => {
  it('requires a 3..500 character reason to restrict a user', () => {
    expect(restrictUserSchema.safeParse({ id: 'u1', reason: 'spam' }).success).toBe(true);
    expect(restrictUserSchema.safeParse({ id: 'u1', reason: 'ab' }).success).toBe(false);
    expect(restrictUserSchema.safeParse({ id: 'u1', reason: 'x'.repeat(501) }).success).toBe(false);
  });

  it('accepts six-digit codes (spaces allowed) and rejects everything else', () => {
    expect(mfaEnableSchema.parse({ code: '123 456' })).toEqual({ code: '123456' });
    for (const bad of ['12345', '1234567', 'abcdef', '']) {
      expect(mfaEnableSchema.safeParse({ code: bad }).success).toBe(false);
    }
  });

  it('needs the password plus a code or a recovery code to change MFA', () => {
    expect(mfaReauthSchema.safeParse({ password: 'pw', mfaCode: '123456' }).success).toBe(true);
    expect(mfaReauthSchema.safeParse({ password: 'pw', recoveryCode: 'abcd-efgh' }).success).toBe(
      true,
    );
    expect(mfaReauthSchema.safeParse({ password: 'pw' }).success).toBe(false);
    expect(mfaReauthSchema.safeParse({ password: 'pw', mfaCode: '' }).success).toBe(false);
    expect(mfaReauthSchema.safeParse({ mfaCode: '123456' }).success).toBe(false);
  });

  it('treats blank or missing MFA fields of the login form as absent', () => {
    const parsed = loginSchema.parse({
      identifier: 'jane',
      password: 'pw',
      mfaCode: null,
      recoveryCode: '  ',
    });
    expect(parsed.mfaCode).toBeUndefined();
    expect(parsed.recoveryCode).toBeUndefined();
    expect(
      loginSchema.safeParse({ identifier: 'jane', password: 'pw', mfaCode: '12' }).success,
    ).toBe(false);
  });
});
