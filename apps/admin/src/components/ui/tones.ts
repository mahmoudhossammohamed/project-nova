/** Plain (non-client) module: server components call these helpers directly. */
export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand';

/** Numeric case priority → tone (higher is more urgent). */
export function priorityTone(priority: number): Tone {
  if (priority >= 10) return 'danger';
  if (priority >= 5) return 'warning';
  if (priority >= 1) return 'info';
  return 'neutral';
}
