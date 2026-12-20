'use client';

import { useState } from 'react';
import { deleteCategoryAction } from '@/actions/content';
import { useServerAction } from '@/components/hooks/use-server-action';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { useT } from '@/i18n/client';
import type { AdminCategory } from '@/lib/api/schemas';
import { CategoryFormDialog } from './category-form-dialog';

export function CreateCategoryButton() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        {t('categories.create')}
      </Button>
      <CategoryFormDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

export function CategoryRowActions({ category }: { category: AdminCategory }) {
  const t = useT();
  const toast = useToast();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const remove = useServerAction(deleteCategoryAction, toast, {
    successMessage: t('categories.toasts.deleted'),
  });
  return (
    <div className="flex justify-end gap-2">
      <Button size="sm" variant="secondary" onClick={() => setEditOpen(true)}>
        {t('common.edit')}
      </Button>
      <Button size="sm" variant="ghost" className="text-bad" onClick={() => setDeleteOpen(true)}>
        {t('common.delete')}
      </Button>
      <CategoryFormDialog open={editOpen} onOpenChange={setEditOpen} category={category} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('categories.dialogs.deleteTitle', { name: category.name })}
        description={t('categories.dialogs.deleteDescription')}
        confirmLabel={t('common.delete')}
        tone="danger"
        size="sm"
        onConfirm={() => remove.run({ id: category.id })}
      />
    </div>
  );
}
