import { NOTIFICATION_GROUPS } from '@nova/shared-contracts';
import { registerDecorator, type ValidationOptions } from 'class-validator';

const CHANNELS = ['inApp', 'push'] as const;

/**
 * Validates a (partial) notification-preferences object:
 * `{ <group in NOTIFICATION_GROUPS>: { inApp?: boolean, push?: boolean } }`.
 * Returns the problems found (empty = valid).
 */
export function validateNotificationPrefs(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return ['notificationPrefs must be an object keyed by notification group'];
  }
  const problems: string[] = [];
  for (const [group, prefs] of Object.entries(value)) {
    if (!(NOTIFICATION_GROUPS as readonly string[]).includes(group)) {
      problems.push(`unknown notification group "${group.slice(0, 40)}"`);
      continue;
    }
    if (typeof prefs !== 'object' || prefs === null || Array.isArray(prefs)) {
      problems.push(`${group} must be an object with ${CHANNELS.join(' / ')} booleans`);
      continue;
    }
    for (const [channel, enabled] of Object.entries(prefs)) {
      if (!(CHANNELS as readonly string[]).includes(channel)) {
        problems.push(`unknown channel "${channel.slice(0, 40)}" in ${group}`);
      } else if (typeof enabled !== 'boolean') {
        problems.push(`${group}.${channel} must be a boolean`);
      }
    }
  }
  return problems;
}

/** Class-validator decorator around `validateNotificationPrefs`. */
export function IsNotificationPrefs(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'isNotificationPrefs',
      target: target.constructor,
      propertyName: propertyKey as string,
      options,
      validator: {
        validate: (value: unknown) => validateNotificationPrefs(value).length === 0,
        defaultMessage: (args) => validateNotificationPrefs(args?.value).join('; '),
      },
    });
  };
}
