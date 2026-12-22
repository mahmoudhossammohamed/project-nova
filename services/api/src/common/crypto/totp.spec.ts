import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  timeStep,
  totpAt,
  verifyTotp,
  totpUri,
} from './totp';

/** RFC 6238 appendix B test secret ("12345678901234567890") – the 6 low digits of the published 8-digit codes. */
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP (RFC 6238)', () => {
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ])('matches the RFC test vector at t=%i', (seconds, expected) => {
    expect(totpAt(RFC_SECRET, timeStep(seconds * 1000))).toBe(expected);
  });

  it('round-trips base32 and generates 160-bit secrets', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(secret))).toBe(secret);
    expect(generateTotpSecret()).not.toBe(secret);
    expect(() => base32Decode('not-base32!')).toThrow();
  });

  describe('verifyTotp', () => {
    const now = 1_700_000_000_000;
    const step = timeStep(now);

    it('accepts the current code and returns its time step', () => {
      expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step), now)).toBe(step);
    });

    it('tolerates one step of clock drift in either direction, not two', () => {
      expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step - 1), now)).toBe(step - 1);
      expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step + 1), now)).toBe(step + 1);
      expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step - 2), now)).toBeNull();
      expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step + 2), now)).toBeNull();
    });

    it.each(['', '12345', '1234567', 'abcdef', '12 456'])(
      'rejects the malformed code "%s"',
      (code) => {
        expect(verifyTotp(RFC_SECRET, code, now)).toBeNull();
      },
    );

    it('rejects a code of another secret', () => {
      const other = generateTotpSecret();
      expect(verifyTotp(RFC_SECRET, totpAt(other, step), now)).toBeNull();
    });
  });

  it('builds an otpauth URI that authenticator apps import', () => {
    const uri = totpUri('ABCDEFGH', 'ada@example.com', 'PROJECT NOVA');
    expect(uri).toMatch(/^otpauth:\/\/totp\/PROJECT%20NOVA:ada%40example\.com\?/);
    expect(uri).toContain('secret=ABCDEFGH');
    expect(uri).toContain('issuer=PROJECT+NOVA');
    expect(uri).toContain('period=30');
    expect(uri).toContain('digits=6');
  });
});
