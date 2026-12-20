'use client';

import { useState } from 'react';
import { deleteRuleAction, toggleRuleAction } from '@/actions/moderation';
import { useServerAction } from '@/components/hooks/use-server-action';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Switch } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import type { ModerationRuleView } from '@/lib/api/schemas';
import { useT } from '@/i18n/client';
import { RuleFormDialog } from './rule-form-dialog';

export function CreateRuleButton() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        {t('rules.create')}
      </Button>
      <RuleFormDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

export function RuleActiveSwitch({ rule }: { rule: ModerationRuleView }) {
  const t = useT();
  const toast = useToast();
  const toggle = useServerAction(toggleRuleAction, toast, { toastErrors: true });
  return (
    <Switch
      checked={rule.isActive}
      disabled={toggle.pending}
      label={t('rules.toggleLabel', { name: rule.name })}
      onCheckedChange={async (isActive) => {
        const result = await toggle.run({ id: rule.id, isActive });
        if (result.ok)
          toast.success(isActive ? t('rules.toasts.activated') : t('rules.toasts.deactivated'));
      }}
    />
  );
}

export function RuleRowActions({ rule }: { rule: ModerationRuleView }) {
  const t = useT();
  const toast = useToast();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const remove = useServerAction(deleteRuleAction, toast, {
    successMessage: t('rules.toasts.deleted'),
  });
  return (
    <div className="flex justify-end gap-2">
      <Button size="sm" variant="secondary" onClick={() => setEditOpen(true)}>
        {t('common.edit')}
      </Button>
      <Button size="sm" variant="ghost" className="text-bad" onClick={() => setDeleteOpen(true)}>
        {t('common.delete')}
      </Button>
      <RuleFormDialog open={editOpen} onOpenChange={setEditOpen} rule={rule} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('rules.dialogs.deleteTitle', { name: rule.name })}
        description={t('rules.dialogs.deleteDescription')}
        confirmLabel={t('common.delete')}
        tone="danger"
        size="sm"
        onConfirm={() => remove.run({ id: rule.id })}
      />
    </div>
  );
}
