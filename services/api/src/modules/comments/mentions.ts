/** `@username` (username rules: `[a-z0-9._]{3,30}`, never ends with `.`/`_`), not preceded by a word char. */
const MENTION_RE = /(?<![\p{L}\p{N}_.@])@([a-z0-9._]{3,31})/giu;

export const MAX_MENTIONS = 10;

/** Distinct lower-case usernames mentioned in `text` (first `MAX_MENTIONS`, in order of appearance). */
export function extractMentions(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(MENTION_RE)) {
    const username = match[1].toLowerCase().replace(/[._]+$/, '');
    if (username.length >= 3 && !username.includes('..')) found.add(username);
    if (found.size >= MAX_MENTIONS) break;
  }
  return [...found];
}
