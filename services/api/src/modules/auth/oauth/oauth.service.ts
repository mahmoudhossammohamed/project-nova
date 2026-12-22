import { Injectable } from '@nestjs/common';
import { APP_SETTING_KEYS, ErrorCode } from '@nova/shared-contracts';
import { randomBytes } from 'node:crypto';
import { isPrismaError, PrismaService } from '../../../database';
import { UserStatus } from '../../../generated/prisma/client';
import type { RequestMetadata } from '../../../common/audit';
import { ApiException } from '../../../common/errors';
import { normalizeLocale, type Locale } from '../../../common/http/locale';
import { userMeInclude, type UserMeSource } from '../../../common/presenters';
import { AccountStateService } from '../../../common/auth';
import { SecurityEventsService } from '../../../common/security';
import { AppSettingsService } from '../../../common/settings';
import { normalizeUsername, checkUsername } from '../../../common/validation';
import { AppConfigService } from '../../../config';
import { AuthService } from '../auth.service';
import { claimUnverifiedAccount } from '../claim-unverified-account';
import type { AuthResponseDto } from '../dto/auth.dto';
import { MfaService, type SecondFactorInput } from '../mfa/mfa.service';
import { PasswordService } from '../password.service';
import { SessionService } from '../session.service';
import {
  OAUTH_PROVIDERS,
  OidcTokenError,
  OidcTokenVerifier,
  type OAuthProvider,
  type VerifiedIdentity,
} from './oidc-token.verifier';

export interface OAuthLoginInput extends SecondFactorInput {
  idToken: string;
  nonce?: string;
  deviceName?: string;
}

export function isOAuthProvider(value: string): value is OAuthProvider {
  return (OAUTH_PROVIDERS as readonly string[]).includes(value);
}

/**
 * Social sign-in with OpenID Connect ID tokens (Google, Apple or one generic OIDC provider).
 *
 * Account linking rules (they exist to stop account take-over through social login):
 *  - the identity is `(provider, sub)`; the e-mail address is only used to find a matching local account;
 *  - a provider e-mail is trusted only when the provider says `email_verified`;
 *  - a local account with the same address is linked only if its own address is verified. When it is
 *    still unverified, the provider just proved the address belongs to the caller – so the password set by
 *    whoever registered it first is destroyed and its sessions are revoked before linking (pre-hijacking defence);
 *  - an existing second factor is enforced exactly like for a password sign-in.
 */
@Injectable()
export class OAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly verifier: OidcTokenVerifier,
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly accountState: AccountStateService,
    private readonly security: SecurityEventsService,
    private readonly settings: AppSettingsService,
  ) {}

  providers(): OAuthProvider[] {
    return this.verifier.enabledProviders();
  }

  async login(
    provider: OAuthProvider,
    input: OAuthLoginInput,
    meta: RequestMetadata,
    locale: Locale,
  ): Promise<AuthResponseDto> {
    if (!this.verifier.isEnabled(provider)) throw ApiException.featureDisabled(`oauth-${provider}`);
    let identity: VerifiedIdentity;
    try {
      identity = await this.verifier.verify(provider, input.idToken, input.nonce);
    } catch (error) {
      if (!(error instanceof OidcTokenError)) throw error;
      await this.security.record('OAUTH_FAILED', { metadata: { provider }, meta });
      throw ApiException.unauthorized(
        'The social sign-in token is invalid',
        ErrorCode.OAUTH_TOKEN_INVALID,
      );
    }

    const user = await this.resolveUser(identity, meta, locale);
    if (user.status === UserStatus.DELETED) {
      throw ApiException.unauthorized(
        'The social sign-in token is invalid',
        ErrorCode.OAUTH_TOKEN_INVALID,
      );
    }
    if (user.mfaEnabled) {
      await this.mfa.assertSecondFactor(
        user.id,
        { mfaCode: input.mfaCode, recoveryCode: input.recoveryCode },
        meta,
      );
    }
    return this.auth.completeSignIn(user, meta, {
      deviceName: input.deviceName,
      method: `oauth:${provider}`,
    });
  }

  private async resolveUser(
    identity: VerifiedIdentity,
    meta: RequestMetadata,
    locale: Locale,
  ): Promise<UserMeSource> {
    const linked = await this.prisma.oAuthIdentity.findUnique({
      where: { provider_subject: { provider: identity.provider, subject: identity.subject } },
      select: { user: { include: userMeInclude } },
    });
    if (linked) return linked.user;

    // First sign-in with this identity: it needs an e-mail address the provider vouches for.
    if (!identity.email || !identity.emailVerified) {
      throw ApiException.badRequest(
        'The provider did not share a verified e-mail address',
        ErrorCode.OAUTH_TOKEN_INVALID,
      );
    }
    const existing = await this.prisma.user.findUnique({
      where: { email: identity.email },
      include: userMeInclude,
    });
    return existing
      ? this.linkExisting(existing, identity, meta)
      : this.createUser(identity, locale, meta);
  }

  private async linkExisting(
    existing: UserMeSource,
    identity: VerifiedIdentity,
    meta: RequestMetadata,
  ): Promise<UserMeSource> {
    if (existing.status === UserStatus.DELETED) {
      throw ApiException.unauthorized(
        'The social sign-in token is invalid',
        ErrorCode.OAUTH_TOKEN_INVALID,
      );
    }

    if (existing.emailVerifiedAt === null) {
      await this.prisma.$transaction(async (tx) => {
        const claimed = await claimUnverifiedAccount(
          tx,
          existing.id,
          existing.email,
          this.passwords.unusablePasswordHash(),
        );
        if (!claimed) throw ApiException.conflict('Account changed, please sign in again');
        await this.sessions.revokeAllForUser(existing.id, { executor: tx });
      });
      await this.accountState.invalidate(existing.id);
    }
    await this.link(existing.id, identity, meta);
    return this.prisma.user.findUniqueOrThrow({
      where: { id: existing.id },
      include: userMeInclude,
    });
  }

  private async createUser(
    identity: VerifiedIdentity,
    locale: Locale,
    meta: RequestMetadata,
  ): Promise<UserMeSource> {
    if (!(await this.settings.getBoolean(APP_SETTING_KEYS.REGISTRATION_OPEN))) {
      throw ApiException.forbidden('Registration is currently closed', ErrorCode.FORBIDDEN);
    }
    const passwordHash = this.passwords.unusablePasswordHash();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const username = await this.availableUsername(identity.email!);
      try {
        const created = await this.prisma.user.create({
          data: {
            email: identity.email!,
            username,
            passwordHash,
            emailVerifiedAt: new Date(),
            profile: {
              create: { displayName: (identity.name ?? username).trim().slice(0, 50) || username },
            },
            settings: { create: { language: normalizeLocale(locale) } },
            oauthIdentities: {
              create: {
                provider: identity.provider,
                subject: identity.subject,
                email: identity.email,
              },
            },
          },
          include: userMeInclude,
        });
        await this.security.record('OAUTH_LINKED', {
          actorId: created.id,
          metadata: { provider: identity.provider, createdAccount: true },
          meta,
        });
        return created;
      } catch (error) {
        if (!isPrismaError(error, 'P2002')) throw error;
        // email taken by a concurrent request, or the generated username collided: retry resolves both
        const raced = await this.prisma.user.findUnique({
          where: { email: identity.email! },
          include: userMeInclude,
        });
        if (raced) return this.linkExisting(raced, identity, meta);
      }
    }
    throw ApiException.conflict('Could not create the account, please try again');
  }

  private async link(
    userId: string,
    identity: VerifiedIdentity,
    meta: RequestMetadata,
  ): Promise<void> {
    try {
      await this.prisma.oAuthIdentity.create({
        data: {
          userId,
          provider: identity.provider,
          subject: identity.subject,
          email: identity.email,
        },
      });
    } catch (error) {
      if (!isPrismaError(error, 'P2002')) throw error;
    }
    await this.security.record('OAUTH_LINKED', {
      actorId: userId,
      metadata: { provider: identity.provider },
      meta,
    });
  }

  private async availableUsername(email: string): Promise<string> {
    const base =
      normalizeUsername(email.split('@')[0] ?? '')
        .replace(/[^a-z0-9._]/g, '')
        .replace(/^[._]+|[._]+$/g, '')
        .replace(/\.{2,}/g, '.')
        .slice(0, 20) || 'user';
    for (let i = 0; i < 10; i += 1) {
      const candidate =
        `${base.length >= 3 ? base : `${base}user`}${randomBytes(3).toString('hex')}`.slice(0, 30);
      if (checkUsername(candidate).valid) {
        const taken = await this.prisma.user.findUnique({
          where: { username: candidate },
          select: { id: true },
        });
        if (!taken) return candidate;
      }
    }
    return `user${randomBytes(8).toString('hex')}`;
  }
}
