'use client';

import { useState } from 'react';
import { resolveAppealAction } from '@/actions/moderation';
import { useServerAction } from '@/components/hooks/use-server-action';
import { StatusPill } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { SelectField } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import type { AppealView } from '@/lib/api/schemas';
import { useT } from '@/i18n/client';

type Decision = 'UPHELD' | 'OVERTURNED';

export function AppealReview({ appeal }: { appeal: AppealView }) {
  const t = useT();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState<Decision>('UPHELD');
  const resolve = useServerAction(resolveAppealAction, toast);
  if (appeal.status !== 'PENDING') return null;

  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          setDecision('UPHELD');
          setOpen(true);
        }}
      >
        {t('appeals.actions.review')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('appeals.dialogs.title')}
        description={t('appeals.dialogs.description')}
        confirmLabel={
          decision === 'UPHELD' ? t('appeals.actions.uphold') : t('appeals.actions.overturn')
        }
        tone={decision === 'OVERTURNED' ? 'danger' : 'primary'}
        reason={{
          required: true,
          label: t('appeals.dialogs.note'),
          help: t('appeals.dialogs.noteHelp'),
          maxLength: 1000,
        }}
        onConfirm={async ({ reason }) => {
          const result = await resolve.run({ id: appeal.id, status: decision, note: reason });
          if (result.ok)
            toast.success(
              decision === 'UPHELD' ? t('appeals.toasts.upheld') : t('appeals.toasts.overturned'),
            );
          return result;
        }}
      >
        <div className="space-y-3 rounded-lg bg-subtle p-3 text-sm">
          <div>
            <p className="text-xs font-medium text-muted">{t('appeals.dialogs.original')}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <StatusPill kind="actionType" value={appeal.action.action} />
              <span className="text-xs text-muted">@{appeal.action.moderator.username}</span>
            </div>
            {appeal.action.reason ? (
              <p className="mt-1 break-words">{appeal.action.reason}</p>
            ) : null}
          </div>
          <div>
            <p className="text-xs font-medium text-muted">{t('appeals.dialogs.userMessage')}</p>
            <p className="mt-1 break-words whitespace-pre-wrap">{appeal.message}</p>
          </div>
        </div>
        <SelectField
          label={t('appeals.dialogs.decision')}
          value={decision}
          onChange={(e) => setDecision(e.target.value as Decision)}
          options={[
            { value: 'UPHELD', label: t('appeals.actions.uphold') },
            { value: 'OVERTURNED', label: t('appeals.actions.overturn') },
          ]}
        />
      </ConfirmDialog>
    </>
  );
}
