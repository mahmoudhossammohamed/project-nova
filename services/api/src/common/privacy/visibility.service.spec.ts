import { UserStatus } from '../../generated/prisma/client';
import { resolveUserAccess } from './visibility.service';

const target = (
  overrides: Partial<{ id: string; status: UserStatus; isPrivate: boolean }> = {},
) => ({
  id: 'target',
  status: UserStatus.ACTIVE,
  isPrivate: false,
  ...overrides,
});
const noRelation = { isBlocked: false, isFollowing: false };

describe('resolveUserAccess', () => {
  it('the owner always sees themselves (even when private or restricted)', () => {
    expect(resolveUserAccess('target', target({ isPrivate: true }), null)).toBe('SELF');
    expect(resolveUserAccess('target', target({ status: UserStatus.SUSPENDED }), null)).toBe(
      'SELF',
    );
  });

  it.each([
    UserStatus.SUSPENDED,
    UserStatus.BANNED,
    UserStatus.PENDING_DELETION,
    UserStatus.DELETED,
  ])('%s accounts are unavailable to everybody else', (status) => {
    expect(resolveUserAccess('viewer', target({ status }), noRelation)).toBe('UNAVAILABLE');
    expect(resolveUserAccess(null, target({ status }), null)).toBe('UNAVAILABLE');
  });

  it('anonymous viewers see public accounts only', () => {
    expect(resolveUserAccess(null, target(), null)).toBe('ALLOWED');
    expect(resolveUserAccess(null, target({ isPrivate: true }), null)).toBe('PRIVATE');
  });

  it('a block in either direction wins over following', () => {
    expect(resolveUserAccess('viewer', target(), { isBlocked: true, isFollowing: false })).toBe(
      'BLOCKED',
    );
    expect(
      resolveUserAccess('viewer', target({ isPrivate: true }), {
        isBlocked: true,
        isFollowing: true,
      }),
    ).toBe('BLOCKED');
  });

  it('private accounts require an accepted follow', () => {
    const priv = target({ isPrivate: true });
    expect(resolveUserAccess('viewer', priv, noRelation)).toBe('PRIVATE');
    expect(resolveUserAccess('viewer', priv, null)).toBe('PRIVATE');
    expect(resolveUserAccess('viewer', priv, { isBlocked: false, isFollowing: true })).toBe(
      'ALLOWED',
    );
  });

  it('public accounts are open to any signed-in viewer', () => {
    expect(resolveUserAccess('viewer', target(), noRelation)).toBe('ALLOWED');
  });
});
