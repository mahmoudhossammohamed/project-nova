'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface TabItem {
  id: string;
  label: string;
  content: ReactNode;
}

/** In-page tabs (WAI-ARIA tabs pattern with arrow/Home/End keys). All panels stay mounted server-rendered. */
export function Tabs({
  items,
  defaultId,
  label,
}: {
  items: TabItem[];
  defaultId?: string;
  label?: string;
}) {
  const base = useId();
  const [active, setActive] = useState(defaultId ?? items[0]?.id);
  const refs = useRef(new Map<string, HTMLButtonElement>());

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = items.findIndex((i) => i.id === active);
    const dir = (document.dir || document.documentElement.dir) === 'rtl' ? -1 : 1;
    let next = index;
    if (event.key === 'ArrowRight') next = index + dir;
    else if (event.key === 'ArrowLeft') next = index - dir;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    const target = items[(next + items.length) % items.length];
    if (target) {
      setActive(target.id);
      refs.current.get(target.id)?.focus();
    }
  }

  return (
    <div>
      <div
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="flex gap-1 overflow-x-auto border-b border-line"
      >
        {items.map((item) => {
          const selected = item.id === active;
          return (
            <button
              key={item.id}
              ref={(el) => {
                if (el) refs.current.set(item.id, el);
                else refs.current.delete(item.id);
              }}
              id={`${base}-tab-${item.id}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={`${base}-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(item.id)}
              className={cn(
                '-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
                selected
                  ? 'border-brand text-brand'
                  : 'border-transparent text-muted hover:text-fg',
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {items.map((item) => (
        <div
          key={item.id}
          id={`${base}-panel-${item.id}`}
          role="tabpanel"
          aria-labelledby={`${base}-tab-${item.id}`}
          hidden={item.id !== active}
          tabIndex={0}
          className="pt-5 outline-none focus-visible:outline-2"
        >
          {item.content}
        </div>
      ))}
    </div>
  );
}

export interface TabLink {
  /** Value of the `tab` search param (omitted for the default tab). */
  id: string;
  label: string;
}

/** URL-driven tabs: each tab is a link to `?tab=<id>` so the selection is shareable and server-rendered. */
export function TabNav({
  tabs,
  param = 'tab',
  defaultId,
  label,
}: {
  tabs: TabLink[];
  param?: string;
  defaultId?: string;
  label?: string;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const current = search.get(param) ?? defaultId ?? tabs[0]?.id;
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((tab) => {
        const params = new URLSearchParams(search.toString());
        if (tab.id === (defaultId ?? tabs[0]?.id)) params.delete(param);
        else params.set(param, tab.id);
        params.delete('page');
        const qs = params.toString();
        const selected = tab.id === current;
        return (
          <Link
            key={tab.id}
            href={qs ? `${pathname}?${qs}` : pathname}
            aria-current={selected ? 'page' : undefined}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
              selected ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
