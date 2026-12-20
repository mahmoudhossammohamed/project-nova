/** Returns a `Cookie` request header with `name` set to `value` (or removed when `value` is null). */
export function replaceCookie(header: string | null, name: string, value: string | null): string {
  const kept = (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(`${name}=`));
  if (value !== null) kept.push(`${name}=${value}`);
  return kept.join('; ');
}
