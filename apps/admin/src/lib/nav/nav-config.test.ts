// @vitest-environment node
import { Permission, type UserRole } from '@nova/shared-contracts';
import { describe, expect, it } from 'vitest';
import {
  NAV_SECTIONS,
  canSee,
  filterNav,
  findNavItem,
  firstAllowedHref,
  isActivePath,
} from './nav-config';

const ids = (role: UserRole) => filterNav(role).flatMap((s) => s.items.map((i) => i.id));

describe('role based navigation', () => {
  it('shows moderators the moderation workspace but not admin-only areas', () => {
    const visible = ids('MODERATOR');
    expect(visible).toEqual(
      expect.arrayContaining([
        'dashboard',
        'users',
        'videos',
        'comments',
        'hashtags',
        'cases',
        'actions',
        'appeals',
        'audit',
      ]),
    );
    expect(visible).not.toContain('categories');
    expect(visible).not.toContain('rules');
    expect(visible).not.toContain('verification');
    expect(visible).not.toContain('settings');
  });

  it('adds category, rule, verification and settings screens for admins', () => {
    expect(ids('ADMIN')).toEqual(
      expect.arrayContaining(['categories', 'rules', 'verification', 'settings']),
    );
  });

  it('shows everything to super admins', () => {
    const all = NAV_SECTIONS.flatMap((s) => s.items.map((i) => i.id));
    expect(ids('SUPER_ADMIN')).toEqual(all);
  });

  it('shows support agents only the user and content lookups their permissions allow', () => {
    expect(ids('SUPPORT')).toEqual(['users', 'videos', 'comments', 'hashtags']);
    expect(firstAllowedHref('SUPPORT')).toBe('/users');
  });

  it('hides everything from regular users and drops empty sections', () => {
    expect(filterNav('USER')).toEqual([]);
    expect(firstAllowedHref('USER')).toBeNull();
    expect(filterNav('MODERATOR').every((s) => s.items.length > 0)).toBe(true);
  });

  it('every nav item is gated by at least one permission', () => {
    for (const section of NAV_SECTIONS)
      for (const item of section.items) expect(item.permissions.length).toBeGreaterThan(0);
  });

  it('checks permissions through the shared contract matrix', () => {
    expect(canSee('MODERATOR', { permissions: [Permission.SETTINGS_WRITE] })).toBe(false);
    expect(canSee('SUPER_ADMIN', { permissions: [Permission.SETTINGS_WRITE] })).toBe(true);
    expect(
      canSee('MODERATOR', { permissions: [Permission.SETTINGS_WRITE, Permission.USERS_READ] }),
    ).toBe(true);
  });
});

describe('active path matching', () => {
  const users = { href: '/users' };
  it('matches exact and nested paths but not look-alikes', () => {
    expect(isActivePath(users, '/users')).toBe(true);
    expect(isActivePath(users, '/users/u1')).toBe(true);
    expect(isActivePath(users, '/users-archive')).toBe(false);
    expect(isActivePath({ href: '/' }, '/users')).toBe(false);
    expect(isActivePath({ href: '/' }, '/')).toBe(true);
  });

  it('finds the most specific nav item', () => {
    expect(findNavItem('/moderation/cases/c1')?.id).toBe('cases');
    expect(findNavItem('/content/videos/v1')?.id).toBe('videos');
    expect(findNavItem('/')?.id).toBe('dashboard');
    expect(findNavItem('/nope')).toBeUndefined();
  });
});
