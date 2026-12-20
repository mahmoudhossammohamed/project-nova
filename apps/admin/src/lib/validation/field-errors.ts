import type { z } from 'zod';

/** Zod issues → `{ 'a.b.0': message }`, first issue per path; messages are catalogue keys run through `translate`. */
export function fieldErrorsFromIssues(
  issues: readonly z.core.$ZodIssue[],
  translate: (messageOrKey: string) => string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const path = issue.path.map(String).join('.');
    if (!(path in out)) out[path] = translate(issue.message);
  }
  return out;
}
