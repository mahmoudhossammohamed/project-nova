import { NOTIFICATION_GROUPS } from '@nova/shared-contracts';
import { validateNotificationPrefs } from './notification-prefs.validator';

describe('validateNotificationPrefs', () => {
  const group = NOTIFICATION_GROUPS[0] as string;

  it('accepts partial objects for known groups and channels', () => {
    expect(validateNotificationPrefs({})).toEqual([]);
    expect(validateNotificationPrefs({ [group]: { push: false } })).toEqual([]);
    expect(validateNotificationPrefs({ [group]: { inApp: true, push: false } })).toEqual([]);
  });

  it.each([null, [], 'x', 5, undefined])('rejects a non-object root (%p)', (value) => {
    expect(validateNotificationPrefs(value)).toHaveLength(1);
  });

  it('rejects unknown groups, unknown channels and non-boolean values', () => {
    expect(validateNotificationPrefs({ nonsense: { push: true } })[0]).toMatch(/unknown/);
    expect(validateNotificationPrefs({ [group]: { sms: true } })[0]).toMatch(/unknown channel/);
    expect(validateNotificationPrefs({ [group]: { push: 'yes' } })[0]).toMatch(/boolean/);
    expect(validateNotificationPrefs({ [group]: true })[0]).toMatch(/object/);
    expect(validateNotificationPrefs({ [group]: [] })[0]).toMatch(/object/);
  });

  it('truncates echoed attacker-controlled keys', () => {
    const [problem] = validateNotificationPrefs({ ['x'.repeat(500)]: {} });
    expect((problem ?? '').length).toBeLessThan(100);
  });
});
