'use client';

import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n/client';
import { cn } from '@/lib/cn';
import { inputClasses } from './form';

/** Search box that reports the typed value after `delay` ms of silence (and immediately on Enter). */
export function SearchInput({
  value,
  onSearch,
  placeholder,
  label,
  delay = 350,
  className,
}: {
  value: string;
  onSearch: (value: string) => void;
  placeholder?: string;
  label?: string;
  delay?: number;
  className?: string;
}) {
  const t = useT();
  const [text, setText] = useState(value);
  const [prevValue, setPrevValue] = useState(value);
  const [lastSent, setLastSent] = useState(value);
  const onSearchRef = useRef(onSearch);

  // External changes (e.g. "clear filters", back navigation) win over local state; the echo of our own
  // search must not overwrite what the user kept typing meanwhile.
  if (value !== prevValue) {
    setPrevValue(value);
    if (value !== lastSent) setText(value);
    setLastSent(value);
  }

  useEffect(() => {
    onSearchRef.current = onSearch;
  });

  useEffect(() => {
    if (text.trim() === lastSent.trim()) return;
    const timer = setTimeout(() => {
      setLastSent(text.trim());
      onSearchRef.current(text.trim());
    }, delay);
    return () => clearTimeout(timer);
  }, [text, lastSent, delay]);

  return (
    <div role="search" className={cn('relative', className)}>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        type="search"
        value={text}
        aria-label={label ?? t('common.search')}
        placeholder={placeholder ?? t('common.searchPlaceholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            setLastSent(text.trim());
            onSearchRef.current(text.trim());
          }
        }}
        className={cn(inputClasses, 'ps-9')}
      />
    </div>
  );
}
