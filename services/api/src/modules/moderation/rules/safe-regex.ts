/**
 * Static ReDoS guard for admin-authored regular expressions. JavaScript has no regex timeout, so the
 * rules engine combines this check (at save time and again at load time) with a hard execution
 * timeout inside a `vm` context and an input length cap. The check is deliberately conservative: a
 * pattern is rejected when it
 *  - is longer than `MAX_REGEX_LENGTH` or does not compile (`u` flag),
 *  - uses back-references or look-behind,
 *  - has more than `MAX_UNBOUNDED_QUANTIFIERS` unbounded quantifiers,
 *  - repeats (`*`, `+`, `{n,}` or a counted repeat above 1) a group that itself contains a repeat
 *    (`(a+)+`, `(a*)*`, `(\w+\s?)*`, `(a{1,9}){1,9}`),
 *  - repeats an alternation whose branches can start with the same character (`(a|ab)*`, `(\w|\d)+`).
 */
export const MAX_REGEX_LENGTH = 200;
export const MAX_UNBOUNDED_QUANTIFIERS = 5;
const MAX_COUNTED_REPEAT = 100;

export interface RegexSafetyResult {
  safe: boolean;
  reason?: string;
}

interface Group {
  hasRepeat: boolean;
  alternatives: string[];
  current: string;
  sawAlternation: boolean;
}

const unsafe = (reason: string): RegexSafetyResult => ({ safe: false, reason });

function firstTokenOf(branch: string): string {
  if (branch.length === 0) return '';
  const c = branch[0];
  if (c === '\\') return branch.slice(0, 2);
  if (c === '[' || c === '.' || c === '(') return '*'; // may match many characters
  return c;
}

/** Overlap of the first tokens of two alternatives (wildcards overlap with everything). */
function overlaps(a: string, b: string): boolean {
  if (a === '' || b === '') return true;
  if (a === '*' || b === '*') return true;
  if (a.startsWith('\\') || b.startsWith('\\')) return a === b || /\\[dwsDWS.]/.test(a + b);
  return a === b;
}

export function checkRegexSafety(pattern: string): RegexSafetyResult {
  if (pattern.length === 0) return unsafe('Pattern must not be empty');
  if (pattern.length > MAX_REGEX_LENGTH) {
    return unsafe(`Pattern must be at most ${MAX_REGEX_LENGTH} characters`);
  }
  try {
    new RegExp(pattern, 'iu');
  } catch (err) {
    return unsafe(`Invalid regular expression: ${(err as Error).message}`);
  }
  if (/\\[1-9]|\\k</.test(pattern)) return unsafe('Back-references are not allowed');
  if (/\(\?<[=!]/.test(pattern)) return unsafe('Look-behind is not allowed');

  const stack: Group[] = [];
  let top: Group = { hasRepeat: false, alternatives: [], current: '', sawAlternation: false };
  let lastAtom: { group: Group | null } | null = null;
  let unbounded = 0;
  let i = 0;
  const push = (text: string) => {
    top.current += text;
  };

  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '\\') {
      push(pattern.slice(i, i + 2));
      lastAtom = { group: null };
      i += 2;
      continue;
    }
    if (c === '[') {
      let j = i + 1;
      if (pattern[j] === '^') j += 1;
      if (pattern[j] === ']') j += 1;
      while (j < pattern.length && pattern[j] !== ']') j += pattern[j] === '\\' ? 2 : 1;
      push('[');
      lastAtom = { group: null };
      i = j + 1;
      continue;
    }
    if (c === '(') {
      stack.push(top);
      top = { hasRepeat: false, alternatives: [], current: '', sawAlternation: false };
      lastAtom = null;
      i += /^\(\?(?::|=|!|<[A-Za-z_][A-Za-z0-9_]*>)/.exec(pattern.slice(i))?.[0].length ?? 1;
      continue;
    }
    if (c === ')') {
      const closed = top;
      closed.alternatives.push(closed.current);
      const parent = stack.pop();
      if (!parent) return unsafe('Unbalanced parentheses');
      parent.hasRepeat ||= closed.hasRepeat;
      top = parent;
      lastAtom = { group: closed };
      push('(');
      i += 1;
      continue;
    }
    if (c === '|') {
      top.alternatives.push(top.current);
      top.current = '';
      top.sawAlternation = true;
      lastAtom = null;
      i += 1;
      continue;
    }
    let quantifier: { min: number; max: number } | null = null;
    if (c === '*') quantifier = { min: 0, max: Infinity };
    else if (c === '+') quantifier = { min: 1, max: Infinity };
    else if (c === '?') quantifier = { min: 0, max: 1 };
    else if (c === '{') {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(i));
      if (m) {
        const min = Number(m[1]);
        const max = m[2] === undefined ? min : m[2] === '' ? Infinity : Number(m[2]);
        if (min > MAX_COUNTED_REPEAT || (max !== Infinity && max > MAX_COUNTED_REPEAT)) {
          return unsafe(`Counted repeats are limited to ${MAX_COUNTED_REPEAT}`);
        }
        quantifier = { min, max };
        i += m[0].length - 1;
      }
    }
    if (quantifier) {
      i += 1;
      if (pattern[i] === '?') i += 1; // lazy modifier
      const repeats = quantifier.max > 1;
      if (quantifier.max === Infinity) {
        unbounded += 1;
        if (unbounded > MAX_UNBOUNDED_QUANTIFIERS) {
          return unsafe(`At most ${MAX_UNBOUNDED_QUANTIFIERS} unbounded repeats are allowed`);
        }
      }
      if (repeats) {
        const group = lastAtom?.group ?? null;
        if (group) {
          if (group.hasRepeat) return unsafe('Nested repeats (e.g. "(a+)+") are not allowed');
          if (group.sawAlternation && quantifier.max === Infinity) {
            const tokens = group.alternatives.map(firstTokenOf);
            for (let a = 0; a < tokens.length; a += 1) {
              for (let b = a + 1; b < tokens.length; b += 1) {
                if (overlaps(tokens[a], tokens[b])) {
                  return unsafe('Repeated alternation with overlapping branches is not allowed');
                }
              }
            }
          }
        }
        top.hasRepeat = true;
      }
      continue;
    }
    push(c);
    lastAtom = { group: null };
    i += 1;
  }
  if (stack.length > 0) return unsafe('Unbalanced parentheses');
  return { safe: true };
}
