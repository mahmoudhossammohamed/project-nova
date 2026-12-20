import { APP_SETTING_KEYS } from '@nova/shared-contracts';
import { ApiException } from '../errors/api-exception';
import { findSettingDefinition, SETTING_DEFINITIONS } from './setting-definitions';
import { validateSettingValue } from './setting-validation';

const definition = (key: string) => {
  const found = findSettingDefinition(key);
  if (!found) throw new Error(`missing definition ${key}`);
  return found;
};

function invalid(key: string, value: unknown): ApiException {
  try {
    validateSettingValue(definition(key), value);
  } catch (error) {
    return error as ApiException;
  }
  throw new Error(`expected ${JSON.stringify(value)} to be rejected for ${key}`);
}

describe('setting definitions', () => {
  it('cover every key of APP_SETTING_KEYS exactly once', () => {
    const defined = SETTING_DEFINITIONS.map((d) => d.key).sort();
    expect(defined).toEqual(Object.values(APP_SETTING_KEYS).sort());
    expect(new Set(defined).size).toBe(defined.length);
  });

  it('are unknown for foreign keys', () => {
    expect(findSettingDefinition('nope.nothing')).toBeUndefined();
  });
});

describe('validateSettingValue', () => {
  it('validates booleans strictly (no truthy strings)', () => {
    expect(validateSettingValue(definition(APP_SETTING_KEYS.STORIES_ENABLED), false)).toBe(false);
    for (const value of ['true', 1, null, undefined]) {
      expect(invalid(APP_SETTING_KEYS.STORIES_ENABLED, value).getStatus()).toBe(400);
    }
  });

  it('validates integer bounds', () => {
    const key = APP_SETTING_KEYS.MAX_VIDEO_SECONDS;
    expect(validateSettingValue(definition(key), 90)).toBe(90);
    for (const value of [0, -5, 36_001, 1.5, '90', NaN]) {
      const error = invalid(key, value);
      expect(error.code).toBe('VALIDATION_FAILED');
      expect(error.details).toEqual([{ field: 'value', message: expect.any(String) }]);
    }
  });

  it('validates and trims strings against the pattern', () => {
    const key = APP_SETTING_KEYS.MIN_APP_VERSION;
    expect(validateSettingValue(definition(key), ' 1.4.0 ')).toBe('1.4.0');
    for (const value of ['1.4', 'v1.4.0', '', 5]) invalid(key, value);
  });
});
