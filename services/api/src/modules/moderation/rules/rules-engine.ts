import * as vm from 'node:vm';
import { checkRegexSafety } from './safe-regex';

export type EngineRuleType = 'KEYWORD' | 'REGEX' | 'LINK_DOMAIN';
export type EngineRuleAction = 'FLAG' | 'HOLD_FOR_REVIEW' | 'BLOCK';

export interface EngineRule {
  id: string;
  name: string;
  type: EngineRuleType;
  pattern: string;
  appliesTo: readonly string[];
  action: EngineRuleAction;
  severity: number;
}

export interface RuleMatch {
  ruleId: string;
  name: string;
  type: EngineRuleType;
  action: EngineRuleAction;
  severity: number;
  /** Short snippet around the hit (never the whole text). */
  excerpt: string;
}

export interface EvaluateOptions {
  /** Called for rules that were skipped (unsafe/invalid pattern, timeout). */
  onSkipped?: (rule: EngineRule, reason: string) => void;
}

/** Longest text that is examined at all (the rest is ignored). */
export const MAX_SCREENED_TEXT = 5000;
/** Regex rules only see this many characters (bounds worst-case polynomial patterns). */
export const MAX_REGEX_INPUT = 2000;
/** Hard wall-clock limit for one regex execution. */
export const REGEX_TIMEOUT_MS = 25;

const EXCERPT_RADIUS = 40;
const CACHE_LIMIT = 500;
const URL_HOST =
  /(?:https?:\/\/|www\.)?((?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,})(?::\d{1,5})?(?=[/?#\s]|$|[^\p{L}\p{N}.-])/giu;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Unicode-normalised (NFKC), lower-cased copy used for all matching. */
export function normalizeForMatching(text: string): string {
  return text.normalize('NFKC').toLowerCase().slice(0, MAX_SCREENED_TEXT);
}

export function parseList(pattern: string): string[] {
  return pattern
    .split(/[,\n]/)
    .map((p) => p.normalize('NFKC').trim().toLowerCase())
    .filter((p) => p.length > 0);
}

export function normalizeDomain(raw: string): string {
  const host = raw
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^www\./, '');
  const end = host.search(/[/?#:]/);
  return end === -1 ? host : host.slice(0, end);
}

const cache = new Map<string, RegExp | null>();
function remember(key: string, build: () => RegExp | null): RegExp | null {
  if (cache.has(key)) return cache.get(key) ?? null;
  const value = build();
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, value);
  return value;
}

// One sandbox shared by every execution: the vm timeout interrupts catastrophic backtracking.
const sandbox = vm.createContext({ re: null as RegExp | null, input: '' });
const execScript = new vm.Script(
  '(function(){ const m = re.exec(input); return m ? [m.index, m[0].length] : null; })()',
);

/** Runs the regex with a hard timeout. Returns `undefined` on timeout, `null` when nothing matched. */
function execWithTimeout(re: RegExp, input: string): [number, number] | null | undefined {
  const box = sandbox as { re: RegExp | null; input: string };
  box.re = re;
  box.input = input;
  try {
    return execScript.runInContext(sandbox, { timeout: REGEX_TIMEOUT_MS }) as
      [number, number] | null;
  } catch {
    return undefined;
  } finally {
    box.re = null;
    box.input = '';
  }
}

function snippet(text: string, index: number, length: number): string {
  const start = Math.max(0, index - EXCERPT_RADIUS);
  const end = Math.min(text.length, index + length + EXCERPT_RADIUS);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`.trim();
}

function matchKeyword(rule: EngineRule, text: string): string | null {
  const re = remember(`k:${rule.id}:${rule.pattern}`, () => {
    const words = parseList(rule.pattern).map(escapeRegExp);
    if (words.length === 0) return null;
    return new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`, 'u');
  });
  if (!re) return null;
  const m = re.exec(text);
  return m ? snippet(text, m.index, m[0].length) : null;
}

function matchDomain(rule: EngineRule, text: string): string | null {
  const domains = parseList(rule.pattern).map(normalizeDomain).filter(Boolean);
  if (domains.length === 0) return null;
  for (const m of text.matchAll(URL_HOST)) {
    const host = m[1].replace(/^www\./, '');
    if (domains.some((d) => host === d || host.endsWith(`.${d}`))) {
      return snippet(text, m.index ?? 0, m[0].length);
    }
  }
  return null;
}

function matchRegex(rule: EngineRule, text: string, options: EvaluateOptions): string | null {
  const re = remember(`r:${rule.id}:${rule.pattern}`, () => {
    const safety = checkRegexSafety(rule.pattern);
    if (!safety.safe) {
      options.onSkipped?.(rule, safety.reason ?? 'unsafe pattern');
      return null;
    }
    return new RegExp(rule.pattern, 'iu');
  });
  if (!re) return null;
  const input = text.slice(0, MAX_REGEX_INPUT);
  const hit = execWithTimeout(re, input);
  if (hit === undefined) {
    cache.set(`r:${rule.id}:${rule.pattern}`, null); // never run a pattern that timed out again
    options.onSkipped?.(rule, 'regex execution timed out');
    return null;
  }
  return hit ? snippet(input, hit[0], hit[1]) : null;
}

/**
 * Pure rule evaluation (no I/O). `context` is the kind of text (`CAPTION`, `COMMENT`, …); only rules
 * whose `appliesTo` contains it are evaluated. Results are advisory input for moderators: see
 * `ContentScreeningService` for what happens with them.
 */
export function evaluateRules(
  rules: readonly EngineRule[],
  context: string,
  rawText: string,
  options: EvaluateOptions = {},
): RuleMatch[] {
  if (!rawText.trim()) return [];
  const text = normalizeForMatching(rawText);
  const matches: RuleMatch[] = [];
  for (const rule of rules) {
    if (!rule.appliesTo.includes(context)) continue;
    let excerpt: string | null = null;
    switch (rule.type) {
      case 'KEYWORD':
        excerpt = matchKeyword(rule, text);
        break;
      case 'LINK_DOMAIN':
        excerpt = matchDomain(rule, text);
        break;
      case 'REGEX':
        excerpt = matchRegex(rule, text, options);
        break;
    }
    if (excerpt !== null) {
      matches.push({
        ruleId: rule.id,
        name: rule.name,
        type: rule.type,
        action: rule.action,
        severity: rule.severity,
        excerpt: excerpt.slice(0, 200),
      });
    }
  }
  return matches;
}

const ACTION_ORDER: Record<EngineRuleAction, number> = { FLAG: 1, HOLD_FOR_REVIEW: 2, BLOCK: 3 };

/** The strictest action among the matches (`null` when nothing matched). */
export function strictestAction(matches: readonly RuleMatch[]): EngineRuleAction | null {
  let result: EngineRuleAction | null = null;
  for (const m of matches) {
    if (result === null || ACTION_ORDER[m.action] > ACTION_ORDER[result]) result = m.action;
  }
  return result;
}
