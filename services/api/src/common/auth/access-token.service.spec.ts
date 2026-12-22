import { JwtService } from '@nestjs/jwt';
import { createHmac } from 'node:crypto';
import type { AppConfigService } from '../../config';
import { ApiException } from '../errors/api-exception';
import { AccessTokenService, keyIdOf } from './access-token.service';

const SECRET_NEW = 'new-signing-secret-0123456789-abcdefghijkl';
const SECRET_OLD = 'old-signing-secret-0123456789-abcdefghijkl';

function service(accessSecret: string, previousSecrets: string[] = [], accessTtlSeconds = 900) {
  const config = {
    jwt: {
      accessSecret,
      previousSecrets,
      accessTtlSeconds,
      issuer: 'nova-api',
      audience: 'nova-clients',
    },
  } as unknown as AppConfigService;
  return new AccessTokenService(new JwtService(), config);
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return (error as ApiException).code;
  }
  return undefined;
}

function forge(header: object, payload: object, secret: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${encode(header)}.${encode(payload)}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

describe('AccessTokenService', () => {
  const claims = (overrides: object = {}) => ({
    sub: 'u1',
    sid: 's1',
    role: 'USER',
    iss: 'nova-api',
    aud: 'nova-clients',
    exp: Math.floor(Date.now() / 1000) + 600,
    ...overrides,
  });

  it('signs HS256 tokens that carry the key fingerprint and verify', async () => {
    const svc = service(SECRET_NEW);
    const token = await svc.sign('u1', 'USER', 's1');
    const header = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString());
    expect(header).toMatchObject({ alg: 'HS256', kid: keyIdOf(SECRET_NEW) });
    expect(await svc.verify(token)).toMatchObject({ sub: 'u1', sid: 's1', role: 'USER' });
  });

  it('the fingerprint does not reveal the secret', () => {
    expect(keyIdOf(SECRET_NEW)).toMatch(/^[0-9a-f]{8}$/);
    expect(SECRET_NEW).not.toContain(keyIdOf(SECRET_NEW));
  });

  describe('signing-key rotation', () => {
    it('keeps accepting tokens of a retired key during the rotation window, but signs with the new one', async () => {
      const oldToken = await service(SECRET_OLD).sign('u1', 'USER', 's1');
      const rotated = service(SECRET_NEW, [SECRET_OLD]);
      expect(await rotated.verify(oldToken)).toMatchObject({ sub: 'u1' });
      const fresh = await rotated.sign('u1', 'USER', 's1');
      expect(JSON.parse(Buffer.from(fresh.split('.')[0]!, 'base64url').toString()).kid).toBe(
        keyIdOf(SECRET_NEW),
      );
    });

    it('rejects tokens of a key that is no longer configured', async () => {
      const oldToken = await service(SECRET_OLD).sign('u1', 'USER', 's1');
      expect(await codeOf(service(SECRET_NEW).verify(oldToken))).toBe('TOKEN_INVALID');
    });

    it('accepts legacy tokens without a kid (signed with any configured key)', async () => {
      const legacy = forge({ alg: 'HS256', typ: 'JWT' }, claims(), SECRET_OLD);
      expect(await service(SECRET_NEW, [SECRET_OLD]).verify(legacy)).toMatchObject({ sub: 'u1' });
      expect(await codeOf(service(SECRET_NEW).verify(legacy))).toBe('TOKEN_INVALID');
    });

    it('a token naming a key must verify with exactly that key', async () => {
      const lying = forge({ alg: 'HS256', kid: keyIdOf(SECRET_OLD) }, claims(), SECRET_NEW);
      expect(await codeOf(service(SECRET_NEW, [SECRET_OLD]).verify(lying))).toBe('TOKEN_INVALID');
    });
  });

  describe('rejection', () => {
    const svc = service(SECRET_NEW);
    const kid = keyIdOf(SECRET_NEW);

    it.each([
      [
        'alg none',
        `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims())).toString('base64url')}.`,
      ],
      [
        'HS512',
        forge({ alg: 'HS512', kid }, claims(), SECRET_NEW).replace(
          /^[^.]+/,
          Buffer.from(JSON.stringify({ alg: 'HS512', kid })).toString('base64url'),
        ),
      ],
      ['wrong audience', forge({ alg: 'HS256', kid }, claims({ aud: 'someone-else' }), SECRET_NEW)],
      ['wrong issuer', forge({ alg: 'HS256', kid }, claims({ iss: 'evil' }), SECRET_NEW)],
      ['missing sid', forge({ alg: 'HS256', kid }, claims({ sid: undefined }), SECRET_NEW)],
      ['missing sub', forge({ alg: 'HS256', kid }, claims({ sub: undefined }), SECRET_NEW)],
      [
        'wrong secret',
        forge({ alg: 'HS256', kid }, claims(), 'attacker-secret-0123456789-abcdefghijkl'),
      ],
      ['garbage', 'not-a-jwt'],
      ['empty', ''],
    ])('%s -> TOKEN_INVALID', async (_name, token) => {
      expect(await codeOf(svc.verify(token))).toBe('TOKEN_INVALID');
    });

    it('expired -> TOKEN_EXPIRED, not TOKEN_INVALID (clients refresh instead of logging out)', async () => {
      const expired = forge(
        { alg: 'HS256', kid },
        claims({ exp: Math.floor(Date.now() / 1000) - 10 }),
        SECRET_NEW,
      );
      expect(await codeOf(svc.verify(expired))).toBe('TOKEN_EXPIRED');
    });

    it('a tampered payload fails the signature check', async () => {
      const token = await svc.sign('u1', 'USER', 's1');
      const [header, , signature] = token.split('.');
      const evil = Buffer.from(JSON.stringify(claims({ role: 'SUPER_ADMIN' }))).toString(
        'base64url',
      );
      expect(await codeOf(svc.verify(`${header}.${evil}.${signature}`))).toBe('TOKEN_INVALID');
    });
  });
});
