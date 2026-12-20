export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

/** Usernames that would collide with routes, brand names or staff impersonation. */
export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  'about',
  'abuse',
  'account',
  'accounts',
  'admin',
  'administrator',
  'analytics',
  'anonymous',
  'api',
  'app',
  'apps',
  'assets',
  'auth',
  'billing',
  'blog',
  'careers',
  'cdn',
  'comment',
  'comments',
  'contact',
  'dashboard',
  'deleted',
  'discover',
  'docs',
  'download',
  'explore',
  'faq',
  'feed',
  'follow',
  'followers',
  'following',
  'help',
  'home',
  'info',
  'internal',
  'legal',
  'login',
  'logout',
  'mail',
  'me',
  'media',
  'messages',
  'moderation',
  'moderator',
  'mod',
  'newsroom',
  'nobody',
  'notifications',
  'nova',
  'null',
  'official',
  'press',
  'privacy',
  'profile',
  'profiles',
  'project',
  'project_nova',
  'projectnova',
  'projects',
  'register',
  'report',
  'root',
  'search',
  'security',
  'settings',
  'share',
  'signin',
  'signup',
  'staff',
  'static',
  'status',
  'stories',
  'story',
  'support',
  'system',
  'team',
  'terms',
  'trending',
  'undefined',
  'upload',
  'user',
  'users',
  'verified',
  'verify',
  'video',
  'videos',
  'web',
  'webmaster',
  'www',
]);

/** Tombstones of purged accounts use `deleted_<id>`; nobody may register such a name. */
export const RESERVED_USERNAME_PREFIXES = ['deleted_'] as const;

export type UsernameIssue =
  'TOO_SHORT' | 'TOO_LONG' | 'INVALID_CHARACTERS' | 'INVALID_FORMAT' | 'RESERVED';

export type UsernameCheck =
  { valid: true; username: string } | { valid: false; reason: UsernameIssue; message: string };

/** Usernames are stored trimmed and lowercase. */
export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase();
}

/** Emails are stored trimmed and lowercase. */
export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

/**
 * Contract rules: `^[a-z0-9._]{3,30}$` after lowercasing, no leading/trailing `.` or `_`, no `..`,
 * and not reserved.
 */
export function checkUsername(input: string): UsernameCheck {
  const username = normalizeUsername(input);
  if (username.length < USERNAME_MIN_LENGTH) {
    return {
      valid: false,
      reason: 'TOO_SHORT',
      message: `Username must be at least ${USERNAME_MIN_LENGTH} characters`,
    };
  }
  if (username.length > USERNAME_MAX_LENGTH) {
    return {
      valid: false,
      reason: 'TOO_LONG',
      message: `Username must be at most ${USERNAME_MAX_LENGTH} characters`,
    };
  }
  if (!/^[a-z0-9._]+$/.test(username)) {
    return {
      valid: false,
      reason: 'INVALID_CHARACTERS',
      message: 'Username may only contain letters, digits, dots and underscores',
    };
  }
  if (/^[._]|[._]$/.test(username) || username.includes('..')) {
    return {
      valid: false,
      reason: 'INVALID_FORMAT',
      message: 'Username cannot start or end with "." or "_" or contain consecutive dots',
    };
  }
  if (
    RESERVED_USERNAMES.has(username) ||
    RESERVED_USERNAME_PREFIXES.some((prefix) => username.startsWith(prefix))
  ) {
    return { valid: false, reason: 'RESERVED', message: 'This username is not available' };
  }
  return { valid: true, username };
}
