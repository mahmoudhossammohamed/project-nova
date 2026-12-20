import { ApiException } from '../errors/api-exception';
import type { SettingDefinition } from './setting-definitions';

/**
 * Validates a value against its definition and returns it normalised. Throws
 * `400 VALIDATION_FAILED` with `details: [{ field: 'value', message }]`.
 */
export function validateSettingValue(
  definition: SettingDefinition,
  value: unknown,
): boolean | number | string {
  const fail = (message: string): never => {
    throw ApiException.validation([{ field: 'value', message }]);
  };
  switch (definition.type) {
    case 'boolean':
      if (typeof value !== 'boolean') fail(`${definition.key} must be a boolean`);
      return value as boolean;
    case 'number': {
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        fail(`${definition.key} must be an integer`);
      }
      const n = value as number;
      if (definition.min !== undefined && n < definition.min) fail(`must be ≥ ${definition.min}`);
      if (definition.max !== undefined && n > definition.max) fail(`must be ≤ ${definition.max}`);
      return n;
    }
    case 'string': {
      if (typeof value !== 'string') fail(`${definition.key} must be a string`);
      const s = (value as string).trim();
      if (definition.pattern && !definition.pattern.test(s)) {
        fail(`must be ${definition.patternHint ?? 'a valid value'}`);
      }
      return s;
    }
  }
}
