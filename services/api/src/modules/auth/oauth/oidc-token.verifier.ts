import { Injectable, Logger } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { AppConfigService } from '../../../config';

export const OAUTH_PROVIDERS = ['google', 'apple', 'oidc'] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export interface VerifiedIdentity {
  provider: OAuthProvider;
  /** The provider's stable user id (`sub`). */
  subject: string;
  email: string | null;
  /** The provider vouches that the user controls `email`. */
  emailVerified: boolean;
  name: string | null;
}

/** Why an ID token was refused (never echoed to the client in detail). */
export class OidcTokenError extends Error {}

interface ProviderSettings {
  issuers: string[];
  audiences: string[];
  jwksUri: string | null;
}

const ALLOWED_ALGORITHMS = ['RS256', 'ES256'];

/**
 * Verifies OpenID Connect ID tokens issued to our own client ids: signature (provider JWKS), issuer,
 * audience, expiry and – when the client supplies one – the nonce. Only asymmetric algorithms are accepted.
 * The mobile/web client performs the provider sign-in and sends us the resulting ID token.
 */
@Injectable()
export class OidcTokenVerifier {
  private readonly logger = new Logger(OidcTokenVerifier.name);
  private readonly keySets = new Map<string, JWTVerifyGetKey>();

  constructor(private readonly config: AppConfigService) {}

  enabledProviders(): OAuthProvider[] {
    return OAUTH_PROVIDERS.filter((provider) => this.settings(provider).audiences.length > 0);
  }

  isEnabled(provider: OAuthProvider): boolean {
    return this.settings(provider).audiences.length > 0;
  }

  async verify(
    provider: OAuthProvider,
    idToken: string,
    nonce?: string,
  ): Promise<VerifiedIdentity> {
    const settings = this.settings(provider);
    if (settings.audiences.length === 0) throw new OidcTokenError('provider disabled');
    try {
      const { payload } = await jwtVerify(idToken, await this.keysFor(provider, settings), {
        issuer: settings.issuers,
        audience: settings.audiences,
        algorithms: ALLOWED_ALGORITHMS,
        clockTolerance: 30,
      });
      if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
        throw new OidcTokenError('missing subject');
      }
      if (nonce !== undefined) assertNonce(payload.nonce, nonce);
      const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
      return {
        provider,
        subject: payload.sub,
        email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : null,
        emailVerified,
        name: typeof payload.name === 'string' ? payload.name : null,
      };
    } catch (error) {
      if (error instanceof OidcTokenError) throw error;
      this.logger.warn(
        `ID token rejected (${provider}): ${error instanceof Error ? error.name : 'error'}`,
      );
      throw new OidcTokenError('invalid token');
    }
  }

  /** Overridable in tests to supply a local key set instead of fetching the provider's JWKS. */
  protected async keysFor(
    provider: OAuthProvider,
    settings: ProviderSettings,
  ): Promise<JWTVerifyGetKey> {
    const cached = this.keySets.get(provider);
    if (cached) return cached;
    const jwksUri = settings.jwksUri ?? (await this.discoverJwksUri(settings.issuers[0]!));
    const keys = createRemoteJWKSet(new URL(jwksUri), { timeoutDuration: 5000 });
    this.keySets.set(provider, keys);
    return keys;
  }

  private async discoverJwksUri(issuer: string): Promise<string> {
    const response = await fetch(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new OidcTokenError('discovery failed');
    const document = (await response.json()) as { jwks_uri?: unknown; issuer?: unknown };
    if (document.issuer !== issuer && document.issuer !== issuer.replace(/\/+$/, '')) {
      throw new OidcTokenError('issuer mismatch in discovery document');
    }
    if (typeof document.jwks_uri !== 'string') throw new OidcTokenError('no jwks_uri');
    return document.jwks_uri;
  }

  protected settings(provider: OAuthProvider): ProviderSettings {
    const { oauth } = this.config.auth;
    switch (provider) {
      case 'google':
        return {
          issuers: ['https://accounts.google.com', 'accounts.google.com'],
          audiences: oauth.google.clientIds,
          jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
        };
      case 'apple':
        return {
          issuers: ['https://appleid.apple.com'],
          audiences: oauth.apple.clientIds,
          jwksUri: 'https://appleid.apple.com/auth/keys',
        };
      case 'oidc':
        return {
          issuers: oauth.oidc.issuer ? [oauth.oidc.issuer] : [],
          audiences: oauth.oidc.issuer ? oauth.oidc.clientIds : [],
          jwksUri: null,
        };
    }
  }
}

/** The token's `nonce` must equal the one the client generated – either as is or as its SHA-256 hex (Apple). */
function assertNonce(claim: unknown, expected: string): void {
  if (typeof claim !== 'string') throw new OidcTokenError('nonce missing');
  const sha = createHash('sha256').update(expected).digest('hex');
  const matches = [expected, sha].some((candidate) => {
    const a = Buffer.from(claim);
    const b = Buffer.from(candidate);
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!matches) throw new OidcTokenError('nonce mismatch');
}
