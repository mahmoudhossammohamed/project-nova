import { APP_SETTING_KEYS } from '@nova/shared-contracts';

export type SettingKind = 'boolean' | 'integer' | 'version';
export type SettingGroup = 'flags' | 'limits' | 'app';

export interface SettingDefinition {
  key: string;
  /** Key under `settings.keys.*` in the message catalogue. */
  labelKey:
    | 'storiesEnabled'
    | 'verificationEnabled'
    | 'registrationOpen'
    | 'maxVideoSeconds'
    | 'maxVideoMb'
    | 'minAppVersion';
  group: SettingGroup;
  kind: SettingKind;
  min?: number;
  max?: number;
}

/** Settings the dashboard can edit (contract §3.11 `AppSetting` keys). */
export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    key: APP_SETTING_KEYS.STORIES_ENABLED,
    labelKey: 'storiesEnabled',
    group: 'flags',
    kind: 'boolean',
  },
  {
    key: APP_SETTING_KEYS.VERIFICATION_ENABLED,
    labelKey: 'verificationEnabled',
    group: 'flags',
    kind: 'boolean',
  },
  {
    key: APP_SETTING_KEYS.REGISTRATION_OPEN,
    labelKey: 'registrationOpen',
    group: 'flags',
    kind: 'boolean',
  },
  {
    key: APP_SETTING_KEYS.MAX_VIDEO_SECONDS,
    labelKey: 'maxVideoSeconds',
    group: 'limits',
    kind: 'integer',
    min: 1,
    max: 36_000,
  },
  {
    key: APP_SETTING_KEYS.MAX_VIDEO_MB,
    labelKey: 'maxVideoMb',
    group: 'limits',
    kind: 'integer',
    min: 1,
    max: 10_240,
  },
  {
    key: APP_SETTING_KEYS.MIN_APP_VERSION,
    labelKey: 'minAppVersion',
    group: 'app',
    kind: 'version',
  },
];

export const findSettingDefinition = (key: string) =>
  SETTING_DEFINITIONS.find((d) => d.key === key);

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** Returns an i18n key describing why `value` is invalid for the setting, or `null` when acceptable. */
export function validateSettingValue(def: SettingDefinition, value: unknown): string | null {
  switch (def.kind) {
    case 'boolean':
      return typeof value === 'boolean' ? null : 'validation.invalidJson';
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) return 'validation.integer';
      if (value < (def.min ?? 0)) return 'validation.positiveInteger';
      if (def.max !== undefined && value > def.max) return 'validation.tooLarge';
      return null;
    case 'version':
      return typeof value === 'string' && VERSION.test(value) ? null : 'validation.invalidVersion';
  }
}
