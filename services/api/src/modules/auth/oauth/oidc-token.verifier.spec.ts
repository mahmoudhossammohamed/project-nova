import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWK,
  type JWTVerifyGetKey,
} from 'jose';
import { createHash } from 'node:crypto';
import type { AppConfigService } from '../../../config';
import { OidcTokenError, OidcTokenVerifier, type OAuthProvider } from './oidc-token.verifier';

const GOOGLE_AUDIENCE = 'google-client-id.apps.example';
const ISSUER = 'https://accounts.google.com';

function config(overrides: Partial<Record<'google' | 'apple', string[]>> = {}): AppConfigService {
  return {
    auth: {
      oauth: {
        google: { clientIds: overrides.google ?? [GOOGLE_AUDIENCE] },
        apple: { clientIds: overrides.apple ?? [] },
        oidc: { issuer: null, clientIds: [] },
      },
    },
  } as unknown as AppConfigService;
}

/** Real signature/claim verification against a local key set instead of the provider's JWKS endpoint. */
class LocalKeysVerifier extends OidcTokenVerifier {
  constructor(
    cfg: AppConfigService,
    private readonly jwks: JWTVerifyGetKey,
  ) {
    super(cfg);
  }
  protected override async keysFor(_provider: OAuthProvider): Promise<JWTVerifyGetKey> {
    return this.jwks;
  }
}

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const publicJwk: JWK = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const verifier = new LocalKeysVerifier(config(), createLocalJWKSet({ keys: [publicJwk] }));
  const sign = (
    claims: Record<string, unknown> = {},
    options: {
      issuer?: string;
      audience?: string;
      expiresIn?: string;
      key?: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
    } = {},
  ) =>
    new SignJWT({ email: 'Ada@Example.com', email_verified: true, name: 'Ada', ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setSubject(typeof claims.sub === 'string' ? claims.sub : 'google-sub-1')
      .setIssuer(options.issuer ?? ISSUER)
      .setAudience(options.audience ?? GOOGLE_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(options.expiresIn ?? '5m')
      .sign(options.key ?? privateKey);
  return { verifier, sign, privateKey };
}

describe('OidcTokenVerifier', () => {
  it('accepts a valid token and normalises the identity', async () => {
    const { verifier, sign } = await setup();
    await expect(verifier.verify('google', await sign())).resolves.toEqual({
      provider: 'google',
      subject: 'google-sub-1',
      email: 'ada@example.com',
      emailVerified: true,
      name: 'Ada',
    });
  });

  it('treats a missing or false email_verified as unverified (also the string "true" of Apple)', async () => {
    const { verifier, sign } = await setup();
    expect(
      (await verifier.verify('google', await sign({ email_verified: false }))).emailVerified,
    ).toBe(false);
    expect(
      (await verifier.verify('google', await sign({ email_verified: undefined }))).emailVerified,
    ).toBe(false);
    expect(
      (await verifier.verify('google', await sign({ email_verified: 'true' }))).emailVerified,
    ).toBe(true);
  });

  it.each([
    ['wrong audience', { audience: 'another-app' }],
    ['wrong issuer', { issuer: 'https://evil.example' }],
    ['expired', { expiresIn: '-1m' }],
  ])('rejects a token with %s', async (_name, options) => {
    const { verifier, sign } = await setup();
    await expect(verifier.verify('google', await sign({}, options))).rejects.toBeInstanceOf(
      OidcTokenError,
    );
  });

  it('rejects a token signed by a different key', async () => {
    const { verifier, sign } = await setup();
    const attacker = await generateKeyPair('RS256');
    await expect(
      verifier.verify('google', await sign({}, { key: attacker.privateKey })),
    ).rejects.toBeInstanceOf(OidcTokenError);
  });

  it('rejects symmetric algorithms (key confusion) and unsigned tokens', async () => {
    const { verifier } = await setup();
    const hs = await new SignJWT({ email: 'a@b.c', email_verified: true })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('x')
      .setIssuer(ISSUER)
      .setAudience(GOOGLE_AUDIENCE)
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('0123456789abcdef0123456789abcdef'));
    await expect(verifier.verify('google', hs)).rejects.toBeInstanceOf(OidcTokenError);
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(
      JSON.stringify({ sub: 'x', iss: ISSUER, aud: GOOGLE_AUDIENCE }),
    ).toString('base64url')}.`;
    await expect(verifier.verify('google', none)).rejects.toBeInstanceOf(OidcTokenError);
    await expect(verifier.verify('google', 'garbage')).rejects.toBeInstanceOf(OidcTokenError);
  });

  it('rejects a token without a subject', async () => {
    const { verifier, privateKey } = await setup();
    const token = await new SignJWT({ email: 'a@b.c', email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience(GOOGLE_AUDIENCE)
      .setExpirationTime('5m')
      .sign(privateKey);
    await expect(verifier.verify('google', token)).rejects.toBeInstanceOf(OidcTokenError);
  });

  describe('nonce', () => {
    it('must match when the client sends one (plain or SHA-256 hex)', async () => {
      const { verifier, sign } = await setup();
      const raw = 'client-nonce-123';
      expect((await verifier.verify('google', await sign({ nonce: raw }), raw)).subject).toBe(
        'google-sub-1',
      );
      const hashed = createHash('sha256').update(raw).digest('hex');
      expect((await verifier.verify('google', await sign({ nonce: hashed }), raw)).subject).toBe(
        'google-sub-1',
      );
    });

    it('rejects a mismatching or missing nonce claim, replays are bound to the original nonce', async () => {
      const { verifier, sign } = await setup();
      await expect(
        verifier.verify('google', await sign({ nonce: 'other' }), 'client-nonce'),
      ).rejects.toBeInstanceOf(OidcTokenError);
      await expect(verifier.verify('google', await sign(), 'client-nonce')).rejects.toBeInstanceOf(
        OidcTokenError,
      );
    });

    it('is not required when the client sends none', async () => {
      const { verifier, sign } = await setup();
      await expect(verifier.verify('google', await sign())).resolves.toBeDefined();
    });
  });

  it('only enabled providers (with at least one client id) verify tokens', async () => {
    const { verifier, sign } = await setup();
    expect(verifier.enabledProviders()).toEqual(['google']);
    expect(verifier.isEnabled('apple')).toBe(false);
    await expect(verifier.verify('apple', await sign())).rejects.toBeInstanceOf(OidcTokenError);
  });
});
