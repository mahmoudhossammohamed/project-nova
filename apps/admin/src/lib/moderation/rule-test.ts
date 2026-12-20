import type { RuleType } from '../api/enums';

/** Client-side preview of a rule against sample text. Informational only: the API evaluates the real rule. */
export function previewRuleMatch(type: RuleType, pattern: string, sample: string): boolean {
  const needle = pattern.trim();
  if (!needle || !sample) return false;
  switch (type) {
    case 'KEYWORD':
      return sample.toLowerCase().includes(needle.toLowerCase());
    case 'REGEX':
      try {
        return new RegExp(needle, 'u').test(sample);
      } catch {
        return false;
      }
    case 'LINK_DOMAIN': {
      const domain = needle.toLowerCase().replace(/^www\./, '');
      const hosts = sample.toLowerCase().match(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}/g) ?? [];
      return hosts.some((raw) => {
        const host = raw.replace(/^https?:\/\//, '').replace(/^www\./, '');
        return host === domain || host.endsWith(`.${domain}`);
      });
    }
    default:
      return false;
  }
}
