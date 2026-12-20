/** Hashtag extraction + normalisation shared by the video create/update flows and search-like features. */

export const MAX_HASHTAG_LENGTH = 50;

const TAG_CHARS = '[\\p{L}\\p{N}\\p{M}_]';
const TAG_IN_TEXT = new RegExp(
  `(?<![\\p{L}\\p{N}\\p{M}_&/#])#(${TAG_CHARS}{1,${MAX_HASHTAG_LENGTH}})(?!${TAG_CHARS})`,
  'gu',
);
const VALID_TAG = new RegExp(`^${TAG_CHARS}{1,${MAX_HASHTAG_LENGTH}}$`, 'u');

/** Lowercase, NFKC-normalised tag without `#`; `null` when it is not a valid tag. */
export function normalizeHashtag(raw: string): string | null {
  const tag = raw.trim().replace(/^#+/, '').normalize('NFKC').toLowerCase();
  return VALID_TAG.test(tag) ? tag : null;
}

/** `#tag`s found in free text (caption), in order of appearance. */
export function extractHashtags(text: string | null | undefined): string[] {
  if (!text) return [];
  const found: string[] = [];
  for (const match of text.matchAll(TAG_IN_TEXT)) {
    const tag = normalizeHashtag(match[1] ?? '');
    if (tag) found.push(tag);
  }
  return found;
}

/**
 * Tags of a video: the ones in the caption followed by the explicit `hashtags` list, normalised,
 * de-duplicated and capped at `max` (invalid entries are ignored).
 */
export function collectHashtags(
  caption: string | null | undefined,
  explicit: readonly string[] | null | undefined,
  max: number,
): string[] {
  const unique = new Set<string>(extractHashtags(caption));
  for (const raw of explicit ?? []) {
    const tag = normalizeHashtag(raw);
    if (tag) unique.add(tag);
  }
  return [...unique].slice(0, max);
}
