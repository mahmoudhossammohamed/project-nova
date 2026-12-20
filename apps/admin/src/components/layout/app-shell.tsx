'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/i18n/client';
import { cn } from '@/lib/cn';
import { Breadcrumbs } from './breadcrumbs';
import { Sidebar } from './sidebar';
import { UserMenu } from './user-menu';

const COLLAPSE_KEY = 'nova_admin_sidebar';

function Brand({ collapsed }: { collapsed: boolean }) {
  const name = process.env.NEXT_PUBLIC_APP_NAME || 'Nova';
  return (
    <Link
      href="/"
      className="flex h-14 items-center gap-2.5 border-b border-line px-4 font-semibold"
    >
      <span
        aria-hidden="true"
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand text-brand-fg"
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className={cn('truncate', collapsed && 'sr-only')}>{name} Admin</span>
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring a browser-only preference after hydration
    if (localStorage.getItem(COLLAPSE_KEY) === '1') setCollapsed(true);
  }, []);

  useEffect(() => {
    // Close the mobile drawer after navigating.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to a route change
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMobileOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  const toggleCollapsed = () => {
    setCollapsed((v) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, v ? '0' : '1');
      } catch {
        // ignore blocked storage
      }
      return !v;
    });
  };

  return (
    <div className="min-h-dvh bg-canvas text-fg">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-brand px-3 py-2 text-brand-fg focus:not-sr-only focus:fixed focus:start-3 focus:top-3"
      >
        {t('shell.skipToContent')}
      </a>

      <aside
        className={cn(
          'fixed inset-y-0 start-0 z-30 hidden flex-col border-e border-line bg-surface transition-[width] lg:flex',
          collapsed ? 'w-[4.25rem]' : 'w-64',
        )}
      >
        <Brand collapsed={collapsed} />
        <Sidebar collapsed={collapsed} />
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-pressed={collapsed}
          aria-label={collapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')}
          className="m-3 rounded-md border border-line px-2 py-1.5 text-xs text-muted hover:bg-subtle hover:text-fg"
        >
          <span
            aria-hidden="true"
            className={cn(
              'inline-block transition-transform rtl:rotate-180',
              collapsed ? '' : 'rotate-180 rtl:rotate-0',
            )}
          >
            »
          </span>
          <span className={cn('ms-2', collapsed && 'sr-only')}>
            {collapsed ? t('common.expand') : t('common.collapse')}
          </span>
        </button>
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-black/50"
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative flex h-full w-72 max-w-[85vw] flex-col bg-surface shadow-xl">
            <Brand collapsed={false} />
            <Sidebar collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      ) : null}

      <div
        className={cn(
          'flex min-h-dvh flex-col transition-[padding]',
          collapsed ? 'lg:ps-[4.25rem]' : 'lg:ps-64',
        )}
      >
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label={t('shell.toggleSidebar')}
            aria-expanded={mobileOpen}
            className="rounded-md p-2 hover:bg-subtle lg:hidden"
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <div className="min-w-0 flex-1">
            <Breadcrumbs />
          </div>
          <UserMenu />
        </header>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-[96rem] flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
