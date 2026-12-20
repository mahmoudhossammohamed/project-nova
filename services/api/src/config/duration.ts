/** Parses `15m`, `30s`, `2h`, `7d` or a bare number of seconds into seconds. */
export function parseDuration(input: string): number {
  const match = /^(\d+)\s*(s|m|h|d)?$/i.exec(input.trim());
  if (!match) throw new Error(`"${input}" is not a valid duration (examples: 900, 15m, 1h, 7d)`);
  const value = Number(match[1]);
  switch ((match[2] ?? 's').toLowerCase()) {
    case 'm':
      return value * 60;
    case 'h':
      return value * 3600;
    case 'd':
      return value * 86_400;
    default:
      return value;
  }
}
