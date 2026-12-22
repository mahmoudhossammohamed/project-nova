export const USER_ROLES = ['USER', 'SUPPORT', 'MODERATOR', 'ADMIN', 'SUPER_ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const Permission = {
  ANALYTICS_READ: 'analytics:read',
  USERS_READ: 'users:read',
  USERS_SUSPEND: 'users:suspend',
  USERS_BAN: 'users:ban',
  USERS_ROLE: 'users:role',
  CONTENT_READ: 'content:read',
  CONTENT_REMOVE: 'content:remove',
  CATEGORIES_MANAGE: 'categories:manage',
  MODERATION_REVIEW: 'moderation:review',
  MODERATION_RULES: 'moderation:rules',
  VERIFICATION_REVIEW: 'verification:review',
  AUDIT_READ: 'audit:read',
  SETTINGS_READ: 'settings:read',
  SETTINGS_WRITE: 'settings:write',
} as const;
export type Permission = (typeof Permission)[keyof typeof Permission];

/** Support agents help users but cannot change account state, remove content or read audit logs. */
const support: Permission[] = [Permission.USERS_READ, Permission.CONTENT_READ];
const moderator: Permission[] = [
  Permission.ANALYTICS_READ,
  Permission.USERS_READ,
  Permission.USERS_SUSPEND,
  Permission.CONTENT_READ,
  Permission.CONTENT_REMOVE,
  Permission.MODERATION_REVIEW,
  Permission.AUDIT_READ,
];
const admin: Permission[] = [
  ...moderator,
  Permission.USERS_BAN,
  Permission.CATEGORIES_MANAGE,
  Permission.MODERATION_RULES,
  Permission.VERIFICATION_REVIEW,
  Permission.SETTINGS_READ,
];
const superAdmin: Permission[] = [...admin, Permission.USERS_ROLE, Permission.SETTINGS_WRITE];

/** Role → permissions (see docs/api/API_CONTRACT.md §7). Regular users have none. */
export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  USER: [],
  SUPPORT: support,
  MODERATOR: moderator,
  ADMIN: admin,
  SUPER_ADMIN: superAdmin,
};

export const ADMIN_ROLES: readonly UserRole[] = ['SUPPORT', 'MODERATOR', 'ADMIN', 'SUPER_ADMIN'];

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function isStaffRole(role: UserRole): boolean {
  return ADMIN_ROLES.includes(role);
}
