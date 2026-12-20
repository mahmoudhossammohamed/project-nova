'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/i18n/client';
import { cn } from '@/lib/cn';
import { filterNav, isActivePath } from '@/lib/nav/nav-config';
import { NavIcon } from './icons';
import { useSessionUser } from './session-provider';

export function Sidebar({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const { t } = useI18n();
  const user = useSessionUser();
  const pathname = usePathname() ?? '/';
  const sections = filterNav(user.role);

  return (
    <nav aria-label={t('shell.navigation')} className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {sections.map((section) => (
        <div key={section.id}>
          <h2
            className={cn(
              'mb-1.5 px-2 text-[0.68rem] font-semibold tracking-wider text-muted uppercase',
              collapsed && 'sr-only',
            )}
          >
            {t(section.labelKey)}
          </h2>
          <ul className="space-y-0.5">
            {section.items.map((item) => {
              const active = isActivePath(item, pathname);
              return (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    prefetch={false}
                    onClick={onNavigate}
                    aria-current={active ? 'page' : undefined}
                    title={collapsed ? t(item.labelKey) : undefined}
                    className={cn(
                      'flex items-center gap-3 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
                      collapsed && 'justify-center',
                      active
                        ? 'bg-brand-soft text-brand'
                        : 'text-muted hover:bg-subtle hover:text-fg',
                    )}
                  >
                    <NavIcon name={item.icon} />
                    <span className={cn('truncate', collapsed && 'sr-only')}>
                      {t(item.labelKey)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
