import type { AppConfigService } from '../../config';
import { DecryptionError, FieldEncryptionService } from './field-encryption.service';
import { maskPhone, normalizePhone } from './phone';

const keyA = Buffer.alloc(32, 1);
const keyB = Buffer.alloc(32, 2);

function service(
  keys: Array<{ id: string; key: Buffer }>,
  blind = 'blind-index-key-for-tests-0123456789',
) {
  return new FieldEncryptionService({
    encryption: { activeKeyId: keys[0]!.id, keys, blindIndexKey: blind },
  } as unknown as AppConfigService);
}

describe('FieldEncryptionService', () => {
  const svc = service([{ id: 'k1', key: keyA }]);

  it('round-trips and never stores the plaintext', () => {
    const stored = svc.encrypt('JBSWY3DPEHPK3PXP', 'mfa-secret');
    expect(stored).toMatch(/^enc1:k1:/);
    expect(stored).not.toContain('JBSWY3DPEHPK3PXP');
    expect(svc.decrypt(stored, 'mfa-secret')).toBe('JBSWY3DPEHPK3PXP');
  });

  it('uses a fresh IV per encryption', () => {
    expect(svc.encrypt('same', 'p')).not.toBe(svc.encrypt('same', 'p'));
  });

  it('binds the ciphertext to its purpose (AAD)', () => {
    const stored = svc.encrypt('+201001234567', 'phone-number');
    expect(() => svc.decrypt(stored, 'mfa-secret')).toThrow(DecryptionError);
  });

  it('detects tampering, truncation and foreign formats', () => {
    const stored = svc.encrypt('secret', 'p');
    const parts = stored.split(':');
    const flipped = Buffer.from(parts[3]!, 'base64url');
    flipped[0] = flipped[0]! ^ 1;
    expect(() =>
      svc.decrypt([...parts.slice(0, 3), flipped.toString('base64url')].join(':'), 'p'),
    ).toThrow(DecryptionError);
    expect(() => svc.decrypt(`${parts[0]}:${parts[1]}:${parts[2]}:AAAA`, 'p')).toThrow(
      DecryptionError,
    );
    expect(() => svc.decrypt('plaintext', 'p')).toThrow(DecryptionError);
    expect(() => svc.decrypt('enc1:unknown:AAAAAAAAAAAAAAAA:AAAA', 'p')).toThrow(DecryptionError);
  });

  describe('key rotation', () => {
    it('decrypts with an old key, encrypts with the new one and rotates rows', () => {
      const old = service([{ id: 'k1', key: keyA }]).encrypt('value', 'p');
      const rotated = service([
        { id: 'k2', key: keyB },
        { id: 'k1', key: keyA },
      ]);
      expect(rotated.decrypt(old, 'p')).toBe('value');
      expect(rotated.needsRotation(old)).toBe(true);
      const moved = rotated.rotate(old, 'p');
      expect(moved).toMatch(/^enc1:k2:/);
      expect(rotated.needsRotation(moved)).toBe(false);
      expect(rotated.decrypt(moved, 'p')).toBe('value');
    });

    it('cannot decrypt once the old key is removed', () => {
      const old = service([{ id: 'k1', key: keyA }]).encrypt('value', 'p');
      expect(() => service([{ id: 'k2', key: keyB }]).decrypt(old, 'p')).toThrow(DecryptionError);
    });
  });

  describe('blind index', () => {
    it('is deterministic, purpose-separated and keyed', () => {
      expect(svc.blindIndex('+20100', 'phone')).toBe(svc.blindIndex('+20100', 'phone'));
      expect(svc.blindIndex('+20100', 'phone')).not.toBe(svc.blindIndex('+20100', 'other'));
      expect(svc.blindIndex('+20100', 'phone')).not.toBe(svc.blindIndex('+20101', 'phone'));
      const other = service([{ id: 'k1', key: keyA }], 'a-different-blind-key-0123456789abcd');
      expect(other.blindIndex('+20100', 'phone')).not.toBe(svc.blindIndex('+20100', 'phone'));
    });
  });
});

describe('phone helpers', () => {
  it.each([
    ['+20 100-123-4567', '+201001234567'],
    ['+20(100)1234567', '+201001234567'],
    [' +1 415 555 2671 ', '+14155552671'],
  ])('normalises %s', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });

  it.each(['01001234567', '+0123456789', '+12', '+1234567890123456', 'abc', '+20 100 abc 4567'])(
    'rejects %s',
    (raw) => {
      expect(normalizePhone(raw)).toBeNull();
    },
  );

  it('masks all but the country prefix and the last digits', () => {
    expect(maskPhone('+201001234567')).toBe('+20********67');
  });
});
