'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useT } from '@/i18n/client';
import { findNavItem } from '@/lib/nav/nav-config';
import { truncate } from '@/lib/format';

/** Breadcrumbs derived from the nav tree: Dashboard › Section item › (detail id). */
export function Breadcrumbs() {
  const t = useT();
  const pathname = usePathname() ?? '/';
  const item = findNavItem(pathname);
  if (pathname === '/' || !item) return null;

  const rest = pathname.slice(item.href.length).split('/').filter(Boolean);
  const crumbs: Array<{ label: string; href?: string }> = [
    { label: t('shell.home'), href: '/' },
    { label: t(item.labelKey), href: rest.length > 0 ? item.href : undefined },
    ...rest.map((segment) => ({ label: truncate(decodeURIComponent(segment), 14) })),
  ];

  return (
    <nav aria-label={t('shell.breadcrumbs')} className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
        {crumbs.map((crumb, i) => (
          <li key={i} className="flex min-w-0 items-center gap-1.5">
            {i > 0 ? (
              <span aria-hidden="true" className="text-line rtl:rotate-180">
                ›
              </span>
            ) : null}
            {crumb.href ? (
              <Link href={crumb.href} className="truncate hover:text-fg hover:underline">
                {crumb.label}
              </Link>
            ) : (
              <span
                aria-current={i === crumbs.length - 1 ? 'page' : undefined}
                className="truncate font-medium text-fg"
              >
                {crumb.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
