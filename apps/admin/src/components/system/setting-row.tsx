'use client';

import { useState } from 'react';
import { updateSettingAction } from '@/actions/settings';
import { useServerAction } from '@/components/hooks/use-server-action';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Switch, TextField } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import type { SettingDefinition } from '@/lib/settings/definitions';
import { validateSettingValue } from '@/lib/settings/definitions';
import { useI18n } from '@/i18n/client';
import { formatDateTime } from '@/lib/format';

export interface SettingRowData {
  def: SettingDefinition;
  /** Current value from the API; `undefined` when the API did not return the key. */
  value: unknown;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** One editable setting. Read-only unless `canWrite`; every change goes through a confirmation. */
export function SettingRow({ data, canWrite }: { data: SettingRowData; canWrite: boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { def } = data;
  const label = t.dynamic(`settings.keys.${def.labelKey}.label`, def.key);
  const description = t.dynamic(`settings.keys.${def.labelKey}.description`, '');
  const [pending, setPending] = useState<unknown>(undefined);
  const [draft, setDraft] = useState(
    data.value === undefined || data.value === null ? '' : String(data.value),
  );
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const save = useServerAction(updateSettingAction, toast, {
    successMessage: t('settings.toasts.saved'),
  });
  const formatValue = (v: unknown) =>
    typeof v === 'boolean' ? (v ? t('settings.enabled') : t('settings.disabled')) : String(v);

  const propose = (value: unknown) => {
    setPending(value);
    setOpen(true);
  };

  function submitDraft() {
    const value =
      def.kind === 'integer' ? (draft.trim() === '' ? NaN : Number(draft)) : draft.trim();
    const problem = validateSettingValue(def, value);
    if (problem) {
      setError(t.dynamic(problem, problem));
      return;
    }
    setError(null);
    propose(value);
  }

  const dirty = data.value === undefined || String(data.value) !== draft.trim();

  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 sm:max-w-md">
        <p className="font-medium">{label}</p>
        {description ? <p className="text-sm text-muted">{description}</p> : null}
        <p className="mt-1 text-xs text-muted">
          <code>{def.key}</code>
          {' · '}
          {data.updatedAt
            ? [
                t('settings.lastUpdated', { when: formatDateTime(data.updatedAt, locale) }),
                data.updatedBy ? t('settings.updatedBy', { name: `@${data.updatedBy}` }) : null,
              ]
                .filter(Boolean)
                .join(' ')
            : t('settings.neverUpdated')}
        </p>
      </div>
      <div className="shrink-0 sm:w-72">
        {def.kind === 'boolean' ? (
          <div className="flex items-center gap-3 sm:justify-end">
            <span className="text-sm text-muted" aria-hidden="true">
              {data.value === undefined ? '—' : formatValue(Boolean(data.value))}
            </span>
            <Switch
              checked={data.value === true}
              disabled={!canWrite || save.pending}
              label={label}
              onCheckedChange={(next) => propose(next)}
            />
          </div>
        ) : canWrite ? (
          <form
            className="flex items-start gap-2"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              submitDraft();
            }}
          >
            <TextField
              label={label}
              labelHidden
              fieldClassName="flex-1"
              inputMode={def.kind === 'integer' ? 'numeric' : 'text'}
              value={draft}
              error={error ?? undefined}
              placeholder={def.kind === 'version' ? '1.0.0' : undefined}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Button type="submit" variant="secondary" disabled={!dirty} loading={save.pending}>
              {t('settings.save')}
            </Button>
          </form>
        ) : (
          <p className="text-sm font-medium sm:text-end">
            {data.value === undefined ? '—' : formatValue(data.value)}
          </p>
        )}
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('settings.dialogs.title', { label })}
        description={t('settings.dialogs.description')}
        confirmLabel={t('settings.save')}
        size="sm"
        onConfirm={() => save.run({ key: def.key, value: pending })}
      >
        <p className="text-sm font-medium">
          {t('settings.dialogs.newValue', {
            value: pending === undefined ? '' : formatValue(pending),
          })}
        </p>
      </ConfirmDialog>
    </li>
  );
}
