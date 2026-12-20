import { decideRotation, generateOpaqueToken, hashToken } from './session.service';

describe('refresh token primitives', () => {
  it('generates 256-bit url-safe tokens that never repeat', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateOpaqueToken()));
    expect(tokens.size).toBe(200);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
  });

  it('hashes deterministically with SHA-256 hex and never returns the input', () => {
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(hashToken('abc')).not.toBe(hashToken('abd'));
  });
});

describe('decideRotation', () => {
  const now = new Date('2026-01-01T12:00:00Z');
  const future = new Date(now.getTime() + 60_000);
  const past = new Date(now.getTime() - 60_000);
  const row = (overrides: Partial<Parameters<typeof decideRotation>[0]> = {}) => ({
    revokedAt: null,
    replacedById: null,
    expiresAt: future,
    ...overrides,
  });

  it('rotates a live token', () => {
    expect(decideRotation(row(), now)).toBe('ROTATE');
  });

  it('treats an already rotated token as reuse (even though rotation also revokes it)', () => {
    expect(decideRotation(row({ replacedById: 'next', revokedAt: past }), now)).toBe('REUSED');
    expect(decideRotation(row({ replacedById: 'next' }), now)).toBe('REUSED');
  });

  it('a token revoked by logout / password reset is simply invalid, not a reuse', () => {
    expect(decideRotation(row({ revokedAt: past }), now)).toBe('REVOKED');
  });

  it('expires at the exact expiry instant', () => {
    expect(decideRotation(row({ expiresAt: past }), now)).toBe('EXPIRED');
    expect(decideRotation(row({ expiresAt: now }), now)).toBe('EXPIRED');
  });

  it('reuse of an expired rotated token is still reported as reuse (attacker replay)', () => {
    expect(decideRotation(row({ replacedById: 'next', expiresAt: past }), now)).toBe('REUSED');
  });
});
