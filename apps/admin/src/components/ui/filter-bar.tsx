'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTransition } from 'react';
import { useT } from '@/i18n/client';
import { buildHref } from '@/lib/table/params';
import { Button } from './button';
import { SearchInput } from './search-input';
import { FormField, inputClasses, type SelectOption } from './form';

export type FilterDef =
  | { type: 'select'; param: string; label: string; options: SelectOption[] }
  | { type: 'text' | 'date' | 'number'; param: string; label: string; placeholder?: string };

/**
 * URL-synced filters for list pages. State lives in the query string (shareable, back-button safe);
 * every change navigates with `router.replace` and resets pagination.
 */
export function FilterBar({
  search,
  filters = [],
}: {
  search?: { placeholder?: string; label?: string; param?: string };
  filters?: FilterDef[];
}) {
  const t = useT();
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const current = Object.fromEntries(params.entries());
  const searchParam = search?.param ?? 'q';

  const update = (patch: Record<string, string | null>) =>
    startTransition(() => router.replace(buildHref(pathname, current, patch), { scroll: false }));

  const managed = [searchParam, ...filters.map((f) => f.param)];
  const active = managed.some((key) => Boolean(current[key]));

  return (
    <div
      role="group"
      aria-label={t('common.filters')}
      aria-busy={pending}
      className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-3 shadow-card"
    >
      {search ? (
        <div className="min-w-56 flex-1 basis-64">
          <SearchInput
            value={current[searchParam] ?? ''}
            placeholder={search.placeholder}
            label={search.label}
            onSearch={(value) => update({ [searchParam]: value || null })}
          />
        </div>
      ) : null}
      {filters.map((filter) => (
        <FormField key={filter.param} label={filter.label} className="min-w-36">
          {(a11y) =>
            filter.type === 'select' ? (
              <select
                {...a11y}
                value={current[filter.param] ?? ''}
                onChange={(e) => update({ [filter.param]: e.target.value || null })}
                className={inputClasses}
              >
                <option value="">{t('common.all')}</option>
                {filter.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <CommitInput
                {...a11y}
                type={filter.type}
                placeholder={filter.placeholder}
                value={current[filter.param] ?? ''}
                onCommit={(value) => update({ [filter.param]: value || null })}
              />
            )
          }
        </FormField>
      ))}
      {active ? (
        <Button
          variant="ghost"
          onClick={() => update(Object.fromEntries(managed.map((k) => [k, null])))}
        >
          {t('common.clearFilters')}
        </Button>
      ) : null}
    </div>
  );
}

/** Text/date/number input that commits on blur or Enter (avoids a request per keystroke). */
function CommitInput({
  value,
  onCommit,
  type,
  ...rest
}: {
  value: string;
  onCommit: (value: string) => void;
  type: 'text' | 'date' | 'number';
  id: string;
  placeholder?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}) {
  return (
    <input
      key={value}
      type={type}
      defaultValue={value}
      className={inputClasses}
      onBlur={(e) => {
        if (e.target.value.trim() !== value) onCommit(e.target.value.trim());
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onCommit(e.currentTarget.value.trim());
      }}
      {...rest}
    />
  );
}
