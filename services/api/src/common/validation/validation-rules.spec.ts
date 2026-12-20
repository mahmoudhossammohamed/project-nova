import { ApiException } from '../errors/api-exception';
import { assertPasswordPolicy, validatePasswordPolicy } from './password-policy';
import { checkUsername, normalizeUsername } from './username-rules';

describe('password policy', () => {
  it.each(['Correct-horse-1', 'abcdefg1', 'كلمةالسر١٢٣٤', 'a'.repeat(127) + '1'])(
    'accepts %p',
    (password) => {
      expect(validatePasswordPolicy(password)).toEqual([]);
    },
  );

  it.each([
    ['short1', 'MIN_LENGTH'],
    ['abcdefghij', 'DIGIT'],
    ['12345678', 'LETTER'],
    ['a'.repeat(129) + '1', 'MAX_LENGTH'],
  ])('rejects %p (%s)', (password, rule) => {
    expect(validatePasswordPolicy(password).map((i) => i.rule)).toContain(rule);
  });

  it('counts characters, not UTF-16 units', () => {
    expect(validatePasswordPolicy('😀😀😀😀😀😀a1')).toEqual([]);
  });

  it('rejects the account’s own email, local part or username (case-insensitive)', () => {
    const context = { email: 'grace.hopper1@example.com', username: 'gracehopper2' };
    for (const password of ['GRACE.HOPPER1@example.com', 'grace.hopper1', 'GraceHopper2']) {
      expect(validatePasswordPolicy(password, context).map((i) => i.rule)).toContain(
        'SAME_AS_IDENTITY',
      );
    }
    expect(validatePasswordPolicy('Different-pass-1', context)).toEqual([]);
  });

  it('assertPasswordPolicy throws 400 WEAK_PASSWORD with field details', () => {
    let error: ApiException | undefined;
    try {
      assertPasswordPolicy('short', {}, 'newPassword');
    } catch (e) {
      error = e as ApiException;
    }
    expect(error).toBeInstanceOf(ApiException);
    expect(error?.getStatus()).toBe(400);
    expect(error?.code).toBe('WEAK_PASSWORD');
    expect(error?.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'newPassword' })]),
    );
    expect(() => assertPasswordPolicy('Correct-horse-1')).not.toThrow();
  });
});

describe('username rules', () => {
  it('normalises case and surrounding whitespace', () => {
    expect(normalizeUsername('  Ada.Lovelace ')).toBe('ada.lovelace');
  });

  it.each(['ada', 'ada_lovelace', 'a.b.c', 'user123', 'x'.repeat(30)])('accepts %p', (name) => {
    expect(checkUsername(name)).toEqual({ valid: true, username: name });
  });

  it.each([
    ['ab', 'TOO_SHORT'],
    ['x'.repeat(31), 'TOO_LONG'],
    ['has space', 'INVALID_CHARACTERS'],
    ['émile', 'INVALID_CHARACTERS'],
    ['a-b-c', 'INVALID_CHARACTERS'],
    ['.leading', 'INVALID_FORMAT'],
    ['trailing.', 'INVALID_FORMAT'],
    ['_under', 'INVALID_FORMAT'],
    ['dou..ble', 'INVALID_FORMAT'],
    ['admin', 'RESERVED'],
    ['ADMIN', 'RESERVED'],
    ['support', 'RESERVED'],
    ['deleted_0123456789abcdef', 'RESERVED'],
  ])('rejects %p (%s)', (name, reason) => {
    const result = checkUsername(name);
    expect(result.valid).toBe(false);
    expect(result).toMatchObject({ reason });
  });
});
