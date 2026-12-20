import { computeCasePriority } from '../case-priority';
import { evaluateRules, strictestAction, type EngineRule } from './rules-engine';
import { checkRegexSafety } from './safe-regex';

const rule = (over: Partial<EngineRule>): EngineRule => ({
  id: 'r1',
  name: 'rule',
  type: 'KEYWORD',
  pattern: 'scam',
  appliesTo: ['CAPTION'],
  action: 'FLAG',
  severity: 3,
  ...over,
});

describe('checkRegexSafety', () => {
  it.each([
    '(a+)+$',
    '(a*)*b',
    '(\\w+\\s?)*x',
    '(a|ab)*c',
    '(a)\\1',
    '(?<=a)b',
    '(',
    'x'.repeat(201),
  ])('rejects %s', (pattern) => expect(checkRegexSafety(pattern).safe).toBe(false));

  it.each(['free\\s+money', 'https?://bit\\.ly/\\w+', '^buy (now|today)$'])(
    'accepts %s',
    (pattern) => expect(checkRegexSafety(pattern).safe).toBe(true),
  );
});

describe('evaluateRules', () => {
  it('matches whole words case/width-insensitively and only in the rule contexts', () => {
    const rules = [rule({ pattern: 'scam, free money' })];
    expect(evaluateRules(rules, 'CAPTION', 'This is a ＳＣＡＭ!')).toHaveLength(1);
    expect(evaluateRules(rules, 'CAPTION', 'scammer')).toHaveLength(0);
    expect(evaluateRules(rules, 'COMMENT', 'scam')).toHaveLength(0);
  });

  it('matches link domains incl. sub-domains but not look-alikes', () => {
    const rules = [rule({ type: 'LINK_DOMAIN', pattern: 'bad.example' })];
    expect(evaluateRules(rules, 'CAPTION', 'go to http://www.bad.example/x')).toHaveLength(1);
    expect(evaluateRules(rules, 'CAPTION', 'a.bad.example')).toHaveLength(1);
    expect(evaluateRules(rules, 'CAPTION', 'notbad.example')).toHaveLength(0);
  });

  it('skips unsafe regex rules instead of running them (ReDoS)', () => {
    const skipped: string[] = [];
    const started = Date.now();
    const matches = evaluateRules(
      [rule({ type: 'REGEX', pattern: '(a+)+$' })],
      'CAPTION',
      `${'a'.repeat(5000)}!`,
      { onSkipped: (_r, reason) => skipped.push(reason) },
    );
    expect(matches).toEqual([]);
    expect(skipped).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('returns the strictest action', () => {
    const matches = evaluateRules(
      [
        rule({ id: 'a' }),
        rule({ id: 'b', action: 'BLOCK' }),
        rule({ id: 'c', action: 'HOLD_FOR_REVIEW' }),
      ],
      'CAPTION',
      'scam',
    );
    expect(strictestAction(matches)).toBe('BLOCK');
    expect(strictestAction([])).toBeNull();
  });
});

describe('computeCasePriority', () => {
  it('grows with reports and severity, stays within 0..100', () => {
    const base = computeCasePriority({ reportsCount: 1, reasons: ['SPAM'], maxFlagSeverity: 0 });
    expect(
      computeCasePriority({ reportsCount: 4, reasons: ['SPAM'], maxFlagSeverity: 0 }),
    ).toBeGreaterThan(base);
    expect(
      computeCasePriority({ reportsCount: 1, reasons: ['SPAM'], maxFlagSeverity: 9 }),
    ).toBeGreaterThan(base);
    expect(
      computeCasePriority({ reportsCount: 999, reasons: ['SELF_HARM'], maxFlagSeverity: 99 }),
    ).toBeLessThanOrEqual(100);
  });
});
