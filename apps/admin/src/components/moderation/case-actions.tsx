'use client';

import { useState, type FormEvent } from 'react';
import { addCaseNoteAction, assignCaseToMeAction, resolveCaseAction } from '@/actions/moderation';
import { useServerAction } from '@/components/hooks/use-server-action';
import { useEnumLabel } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { CheckboxField, SelectField, TextAreaField, TextField } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { CASE_RESOLUTIONS, type CaseResolution } from '@/lib/api/enums';
import type { ActionResult } from '@/lib/actions/types';
import { useT } from '@/i18n/client';
import { localInputToIso } from '@/components/users/user-actions';

export function CaseActions({
  id,
  status,
  assigned,
  canRemove,
}: {
  id: string;
  status: string;
  /** True when the case is already assigned to the current moderator. */
  assigned: boolean;
  /** The reported content is not a user, so "also remove" applies. */
  canRemove: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const label = useEnumLabel();
  const [open, setOpen] = useState(false);
  const [resolution, setResolution] = useState<CaseResolution>('NO_ACTION');
  const [remove, setRemove] = useState(false);
  const [suspend, setSuspend] = useState(false);
  const [until, setUntil] = useState('');
  const [untilError, setUntilError] = useState<string | null>(null);
  const assign = useServerAction(assignCaseToMeAction, toast, {
    successMessage: t('cases.toasts.assigned'),
    toastErrors: true,
  });
  const resolve = useServerAction(resolveCaseAction, toast, {
    successMessage: t('cases.toasts.resolved'),
  });
  if (status === 'RESOLVED') return null;

  const openDialog = () => {
    setResolution('NO_ACTION');
    setRemove(false);
    setSuspend(false);
    setUntil('');
    setUntilError(null);
    setOpen(true);
  };

  const confirm = async ({ reason }: { reason: string }): Promise<ActionResult<unknown>> => {
    const result = await resolve.run({
      id,
      resolution,
      note: reason,
      ...(remove ? { remove: true } : {}),
      ...(suspend && until ? { suspendUntil: localInputToIso(until) } : {}),
    });
    if (!result.ok) setUntilError(result.error.fieldErrors?.suspendUntil ?? null);
    return result;
  };

  return (
    <>
      {assigned ? null : (
        <Button
          variant="secondary"
          loading={assign.pending}
          onClick={() => void assign.run({ id })}
        >
          {t('cases.actions.assignToMe')}
        </Button>
      )}
      <Button variant="primary" onClick={openDialog}>
        {t('cases.actions.resolve')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('cases.dialogs.resolveTitle')}
        description={t('cases.dialogs.resolveDescription')}
        confirmLabel={t('cases.actions.resolve')}
        reason={{
          required: true,
          label: t('cases.dialogs.note'),
          help: t('cases.dialogs.noteHelp'),
          maxLength: 1000,
        }}
        beforeConfirm={() => {
          if (suspend && !until) {
            setUntilError(t('validation.untilRequired'));
            return false;
          }
          setUntilError(null);
          return true;
        }}
        onConfirm={confirm}
      >
        <SelectField
          label={t('cases.dialogs.resolution')}
          value={resolution}
          onChange={(e) => setResolution(e.target.value as CaseResolution)}
          options={CASE_RESOLUTIONS.map((r) => ({ value: r, label: label('resolution', r) }))}
        />
        {canRemove ? (
          <CheckboxField
            label={t('cases.dialogs.remove')}
            checked={remove}
            onChange={(e) => setRemove(e.target.checked)}
          />
        ) : null}
        <CheckboxField
          label={t('cases.dialogs.suspend')}
          checked={suspend}
          onChange={(e) => setSuspend(e.target.checked)}
        />
        {suspend ? (
          <TextField
            label={t('cases.dialogs.suspendUntil')}
            help={t('cases.dialogs.suspendUntilHelp')}
            type="datetime-local"
            required
            value={until}
            error={untilError ?? undefined}
            onChange={(e) => setUntil(e.target.value)}
          />
        ) : null}
      </ConfirmDialog>
    </>
  );
}

export function AddNoteForm({ id }: { id: string }) {
  const t = useT();
  const toast = useToast();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = useServerAction(addCaseNoteAction, toast, {
    successMessage: t('cases.toasts.noteAdded'),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (add.pending) return;
    if (!body.trim()) {
      setError(t('validation.required'));
      return;
    }
    setError(null);
    const result = await add.run({ id, body });
    if (result.ok) setBody('');
    else setError(result.error.fieldErrors?.body ?? result.error.message);
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-2">
      <TextAreaField
        label={t('cases.detail.addNote')}
        labelHidden
        placeholder={t('cases.detail.notePlaceholder')}
        value={body}
        maxLength={2000}
        rows={3}
        error={error ?? undefined}
        onChange={(e) => setBody(e.target.value)}
      />
      <div className="flex justify-end">
        <Button type="submit" size="sm" variant="secondary" loading={add.pending}>
          {t('cases.detail.addNote')}
        </Button>
      </div>
    </form>
  );
}
