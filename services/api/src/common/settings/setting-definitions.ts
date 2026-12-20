import { APP_SETTING_KEYS } from '@nova/shared-contracts';
import type { AppConfig } from '../../config';

export type SettingType = 'boolean' | 'number' | 'string';

export interface SettingDefinition {
  key: string;
  type: SettingType;
  description: string;
  /** Inclusive bounds for numbers. */
  min?: number;
  max?: number;
  /** Validation for strings. */
  pattern?: RegExp;
  patternHint?: string;
  /** Value used while no row exists in `app_settings`. */
  defaultValue: (config: AppConfig) => boolean | number | string;
}

/**
 * Every runtime setting understood by the API. Add new flags/limits here (and to `APP_SETTING_KEYS`
 * in shared-contracts); unknown keys are rejected by `AppSettingsService.set`.
 */
export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    key: APP_SETTING_KEYS.STORIES_ENABLED,
    type: 'boolean',
    description: 'Stories feature flag (off ⇒ every stories route answers 404 FEATURE_DISABLED)',
    defaultValue: () => true,
  },
  {
    key: APP_SETTING_KEYS.VERIFICATION_ENABLED,
    type: 'boolean',
    description:
      'Verified-badge applications (off ⇒ verification routes answer 404 FEATURE_DISABLED)',
    defaultValue: () => false,
  },
  {
    key: APP_SETTING_KEYS.REGISTRATION_OPEN,
    type: 'boolean',
    description: 'Whether new accounts can register',
    defaultValue: (config) => config.auth.registrationOpenDefault,
  },
  {
    key: APP_SETTING_KEYS.MAX_VIDEO_SECONDS,
    type: 'number',
    min: 1,
    max: 36_000,
    description: 'Maximum duration of an uploaded video in seconds',
    defaultValue: (config) => config.uploads.maxVideoSeconds,
  },
  {
    key: APP_SETTING_KEYS.MAX_VIDEO_MB,
    type: 'number',
    min: 1,
    max: 10_000,
    description: 'Maximum size of an uploaded video in MB',
    defaultValue: (config) => config.uploads.maxVideoMb,
  },
  {
    key: APP_SETTING_KEYS.MIN_APP_VERSION,
    type: 'string',
    pattern: /^\d+\.\d+\.\d+$/,
    patternHint: 'a semantic version such as 1.2.0',
    description: 'Minimum supported mobile app version (older apps should prompt an update)',
    defaultValue: () => '0.0.0',
  },
];

export function findSettingDefinition(key: string): SettingDefinition | undefined {
  return SETTING_DEFINITIONS.find((d) => d.key === key);
}
