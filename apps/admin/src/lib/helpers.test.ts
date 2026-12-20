// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatDateTime,
  formatDurationMs,
  formatNumber,
  formatPercent,
  formatSeconds,
  initials,
  truncate,
} from './format';
import { previewRuleMatch } from './moderation/rule-test';
import { safeHttpUrl } from './safe-url';
import {
  SETTING_DEFINITIONS,
  findSettingDefinition,
  validateSettingValue,
} from './settings/definitions';
import {
  banUserSchema,
  categoryFormSchema,
  resolveAppealSchema,
  ruleFormSchema,
  suspendUserSchema,
  updateSettingSchema,
  validateRegexPattern,
} from './validation/schemas';

describe('format helpers', () => {
  it('formats deterministically in UTC and handles missing values', () => {
    expect(formatDateTime('2025-03-04T10:05:00Z')).toContain('2025');
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('nonsense')).toBe('—');
    expect(formatNumber(1234567)).toBe('1,234,567');
    expect(formatNumber(undefined)).toBe('—');
    expect(formatPercent(0.425)).toBe('42.5%');
  });

  it('formats sizes and durations', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 ** 3)).toBe('5 GB');
    expect(formatDurationMs(65_000)).toBe('1:05');
    expect(formatDurationMs(3_725_000)).toBe('1:02:05');
    expect(formatSeconds(95)).toBe('1m 35s');
    expect(formatSeconds(5400)).toBe('1h 30m');
    expect(formatSeconds(-1)).toBe('—');
  });

  it('truncates and builds initials', () => {
    expect(truncate('abcdefghij', 5)).toHaveLength(5);
    expect(initials('Jane Doe')).toBe('JD');
  });
});

describe('safeHttpUrl', () => {
  it('only passes http(s) URLs', () => {
    expect(safeHttpUrl('https://cdn.example.com/doc.pdf?sig=1')).toBe(
      'https://cdn.example.com/doc.pdf?sig=1',
    );
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,<script>')).toBeNull();
    expect(safeHttpUrl('/relative')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});

describe('previewRuleMatch', () => {
  it('matches keywords case-insensitively', () => {
    expect(previewRuleMatch('KEYWORD', 'Spam', 'this is SPAM!')).toBe(true);
    expect(previewRuleMatch('KEYWORD', 'spam', 'fine')).toBe(false);
  });
  it('evaluates regexes and tolerates invalid ones', () => {
    expect(previewRuleMatch('REGEX', '\\d{3}-\\d{4}', 'call 555-1234')).toBe(true);
    expect(previewRuleMatch('REGEX', '(', 'x')).toBe(false);
  });
  it('matches link domains including subdomains but not look-alikes', () => {
    expect(previewRuleMatch('LINK_DOMAIN', 'bad.com', 'see https://www.bad.com/x')).toBe(true);
    expect(previewRuleMatch('LINK_DOMAIN', 'bad.com', 'visit sub.bad.com')).toBe(true);
    expect(previewRuleMatch('LINK_DOMAIN', 'bad.com', 'notbad.com')).toBe(false);
  });
  it('is false for empty input', () => {
    expect(previewRuleMatch('KEYWORD', '', 'text')).toBe(false);
    expect(previewRuleMatch('KEYWORD', 'a', '')).toBe(false);
  });
});

describe('settings definitions', () => {
  it('covers the contract setting keys with typed validation', () => {
    const def = (key: string) => {
      const d = findSettingDefinition(key);
      if (!d) throw new Error(`missing ${key}`);
      return d;
    };
    expect(SETTING_DEFINITIONS.length).toBeGreaterThanOrEqual(6);
    expect(validateSettingValue(def('stories.enabled'), true)).toBeNull();
    expect(validateSettingValue(def('stories.enabled'), 'true')).not.toBeNull();
    expect(validateSettingValue(def('upload.maxVideoSeconds'), 300)).toBeNull();
    expect(validateSettingValue(def('upload.maxVideoSeconds'), 0)).not.toBeNull();
    expect(validateSettingValue(def('upload.maxVideoSeconds'), 1.5)).not.toBeNull();
    expect(validateSettingValue(def('upload.maxVideoSeconds'), 99_999)).not.toBeNull();
    expect(validateSettingValue(def('app.minVersion'), '1.2.3')).toBeNull();
    expect(validateSettingValue(def('app.minVersion'), 'v1.2')).not.toBeNull();
  });

  it('only accepts known keys with valid values in the update schema', () => {
    expect(updateSettingSchema.safeParse({ key: 'registration.open', value: false }).success).toBe(
      true,
    );
    expect(updateSettingSchema.safeParse({ key: 'unknown.key', value: 1 }).success).toBe(false);
    expect(updateSettingSchema.safeParse({ key: 'upload.maxVideoMb', value: 'big' }).success).toBe(
      false,
    );
  });
});

describe('validation schemas', () => {
  it('requires a meaningful reason for ban and suspend', () => {
    expect(banUserSchema.safeParse({ id: 'u1', reason: '  ' }).success).toBe(false);
    expect(banUserSchema.safeParse({ id: 'u1', reason: 'Repeated spam' }).success).toBe(true);
    expect(banUserSchema.safeParse({ id: '../etc', reason: 'Repeated spam' }).success).toBe(false);
  });

  it('suspend `until` must be a future date and is normalised to ISO', () => {
    const past = suspendUserSchema.safeParse({
      id: 'u1',
      reason: 'abuse',
      until: '2001-01-01T00:00',
    });
    expect(past.success).toBe(false);
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const ok = suspendUserSchema.safeParse({ id: 'u1', reason: 'abuse', until: future });
    expect(ok.success && ok.data.until).toBe(future);
    const none = suspendUserSchema.safeParse({ id: 'u1', reason: 'abuse', until: '' });
    expect(none.success && none.data.until).toBeUndefined();
  });

  it('appeal decisions cannot stay pending', () => {
    expect(
      resolveAppealSchema.safeParse({ id: 'a1', status: 'PENDING', note: 'because' }).success,
    ).toBe(false);
    expect(
      resolveAppealSchema.safeParse({ id: 'a1', status: 'UPHELD', note: 'because' }).success,
    ).toBe(true);
  });

  describe('categoryFormSchema', () => {
    const valid = {
      slug: 'Travel',
      name: 'Travel',
      sortOrder: '3',
      isActive: true,
      translations: { ar: { name: 'سفر', description: '' }, fr: { name: '', description: '' } },
    };

    it('normalises slugs, coerces numbers and drops empty translations', () => {
      const parsed = categoryFormSchema.parse(valid);
      expect(parsed.slug).toBe('travel');
      expect(parsed.sortOrder).toBe(3);
      expect(Object.keys(parsed.translations)).toEqual(['ar']);
      expect(parsed.description).toBeNull();
    });

    it('rejects bad slugs, locales and icon keys', () => {
      expect(categoryFormSchema.safeParse({ ...valid, slug: 'Not A Slug!' }).success).toBe(false);
      expect(
        categoryFormSchema.safeParse({
          ...valid,
          translations: { 'not a locale': { name: 'x', description: '' } },
        }).success,
      ).toBe(false);
      expect(categoryFormSchema.safeParse({ ...valid, iconKey: '<svg>' }).success).toBe(false);
      expect(categoryFormSchema.safeParse({ ...valid, sortOrder: '-2' }).success).toBe(false);
    });
  });

  describe('ruleFormSchema', () => {
    const base = {
      name: 'No spam',
      type: 'KEYWORD',
      pattern: 'spam',
      appliesTo: ['COMMENT'],
      action: 'FLAG',
      severity: '3',
      isActive: true,
    };

    it('accepts a valid keyword rule and coerces severity', () => {
      const r = ruleFormSchema.safeParse(base);
      expect(r.success && r.data.severity).toBe(3);
    });

    it('validates regex patterns, including unsafe nested quantifiers', () => {
      expect(
        ruleFormSchema.safeParse({ ...base, type: 'REGEX', pattern: '(unclosed' }).success,
      ).toBe(false);
      expect(ruleFormSchema.safeParse({ ...base, type: 'REGEX', pattern: '(a+)+$' }).success).toBe(
        false,
      );
      expect(
        ruleFormSchema.safeParse({ ...base, type: 'REGEX', pattern: '^\\d{3}-\\d{4}$' }).success,
      ).toBe(true);
      expect(validateRegexPattern('x'.repeat(301))).toBe('validation.patternTooLong');
      expect(validateRegexPattern('(')).toBe('validation.invalidRegex');
      expect(validateRegexPattern('(a+)+')).toBe('validation.regexUnsafe');
      expect(validateRegexPattern('abc')).toBeNull();
    });

    it('requires a domain for LINK_DOMAIN rules, a target and a sane severity', () => {
      expect(
        ruleFormSchema.safeParse({ ...base, type: 'LINK_DOMAIN', pattern: 'not a domain' }).success,
      ).toBe(false);
      expect(
        ruleFormSchema.safeParse({ ...base, type: 'LINK_DOMAIN', pattern: 'bad.example' }).success,
      ).toBe(true);
      expect(ruleFormSchema.safeParse({ ...base, appliesTo: [] }).success).toBe(false);
      expect(ruleFormSchema.safeParse({ ...base, severity: '11' }).success).toBe(false);
    });
  });
});
