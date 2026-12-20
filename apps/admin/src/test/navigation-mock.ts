import { vi } from 'vitest';

/** Mutable stand-in for the App Router hooks used by URL-synced components. */
export const navigation = {
  pathname: '/users',
  search: new URLSearchParams(),
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  reset(pathname = '/users', search = '') {
    this.pathname = pathname;
    this.search = new URLSearchParams(search);
    this.push.mockReset();
    this.replace.mockReset();
    this.refresh.mockReset();
  },
};

export const navigationModule = {
  usePathname: () => navigation.pathname,
  useSearchParams: () => navigation.search,
  useRouter: () => ({
    push: navigation.push,
    replace: navigation.replace,
    refresh: navigation.refresh,
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  redirect: vi.fn(),
  notFound: vi.fn(),
};
