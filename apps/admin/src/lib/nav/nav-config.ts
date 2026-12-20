import { Permission, hasPermission, type UserRole } from '@nova/shared-contracts';
import type { MessageKey } from '@/i18n/translate';

export type IconName =
  | 'dashboard'
  | 'chart'
  | 'users'
  | 'badge'
  | 'video'
  | 'comment'
  | 'folder'
  | 'hash'
  | 'flag'
  | 'rules'
  | 'history'
  | 'scale'
  | 'audit'
  | 'settings';

export interface NavItem {
  id: string;
  href: string;
  labelKey: MessageKey;
  icon: IconName;
  /** Visible when the role has at least one of these permissions (UI hint only; the API enforces). */
  permissions: readonly Permission[];
}

export interface NavSection {
  id: string;
  labelKey: MessageKey;
  items: readonly NavItem[];
}

export const NAV_SECTIONS: readonly NavSection[] = [
  {
    id: 'overview',
    labelKey: 'nav.overview',
    items: [
      {
        id: 'dashboard',
        href: '/',
        labelKey: 'nav.dashboard',
        icon: 'dashboard',
        permissions: [Permission.ANALYTICS_READ],
      },
      {
        id: 'analytics',
        href: '/analytics',
        labelKey: 'nav.analytics',
        icon: 'chart',
        permissions: [Permission.ANALYTICS_READ],
      },
    ],
  },
  {
    id: 'community',
    labelKey: 'nav.community',
    items: [
      {
        id: 'users',
        href: '/users',
        labelKey: 'nav.users',
        icon: 'users',
        permissions: [Permission.USERS_READ],
      },
      {
        id: 'verification',
        href: '/verification',
        labelKey: 'nav.verification',
        icon: 'badge',
        permissions: [Permission.VERIFICATION_REVIEW],
      },
    ],
  },
  {
    id: 'content',
    labelKey: 'nav.content',
    items: [
      {
        id: 'videos',
        href: '/content/videos',
        labelKey: 'nav.videos',
        icon: 'video',
        permissions: [Permission.CONTENT_READ],
      },
      {
        id: 'comments',
        href: '/content/comments',
        labelKey: 'nav.comments',
        icon: 'comment',
        permissions: [Permission.CONTENT_READ],
      },
      {
        id: 'categories',
        href: '/content/categories',
        labelKey: 'nav.categories',
        icon: 'folder',
        permissions: [Permission.CATEGORIES_MANAGE],
      },
      {
        id: 'hashtags',
        href: '/content/hashtags',
        labelKey: 'nav.hashtags',
        icon: 'hash',
        permissions: [Permission.CONTENT_READ],
      },
    ],
  },
  {
    id: 'moderation',
    labelKey: 'nav.moderation',
    items: [
      {
        id: 'cases',
        href: '/moderation/cases',
        labelKey: 'nav.cases',
        icon: 'flag',
        permissions: [Permission.MODERATION_REVIEW],
      },
      {
        id: 'rules',
        href: '/moderation/rules',
        labelKey: 'nav.rules',
        icon: 'rules',
        permissions: [Permission.MODERATION_RULES],
      },
      {
        id: 'actions',
        href: '/moderation/actions',
        labelKey: 'nav.actions',
        icon: 'history',
        permissions: [Permission.MODERATION_REVIEW],
      },
      {
        id: 'appeals',
        href: '/moderation/appeals',
        labelKey: 'nav.appeals',
        icon: 'scale',
        permissions: [Permission.MODERATION_REVIEW],
      },
    ],
  },
  {
    id: 'system',
    labelKey: 'nav.system',
    items: [
      {
        id: 'audit',
        href: '/audit-log',
        labelKey: 'nav.auditLog',
        icon: 'audit',
        permissions: [Permission.AUDIT_READ],
      },
      {
        id: 'settings',
        href: '/settings',
        labelKey: 'nav.settings',
        icon: 'settings',
        permissions: [Permission.SETTINGS_READ],
      },
    ],
  },
];

export const canSee = (role: UserRole, item: Pick<NavItem, 'permissions'>) =>
  item.permissions.some((p) => hasPermission(role, p));

/** Sections/items the role may use; empty sections are dropped. */
export function filterNav(
  role: UserRole,
  sections: readonly NavSection[] = NAV_SECTIONS,
): NavSection[] {
  return sections
    .map((section) => ({ ...section, items: section.items.filter((item) => canSee(role, item)) }))
    .filter((section) => section.items.length > 0);
}

export function isActivePath(item: Pick<NavItem, 'href'>, pathname: string): boolean {
  if (item.href === '/') return pathname === '/';
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** The nav item owning `pathname` (longest matching prefix). */
export function findNavItem(
  pathname: string,
  sections: readonly NavSection[] = NAV_SECTIONS,
): NavItem | undefined {
  let best: NavItem | undefined;
  for (const section of sections) {
    for (const item of section.items) {
      if (isActivePath(item, pathname) && (!best || item.href.length > best.href.length))
        best = item;
    }
  }
  return best;
}

/** First page of the dashboard the role may open (used when `/` is not allowed). */
export function firstAllowedHref(role: UserRole): string | null {
  return filterNav(role)[0]?.items[0]?.href ?? null;
}
