'use client';

import { useId, useState, type FormEvent } from 'react';
import { saveCategoryAction } from '@/actions/content';
import { useServerAction } from '@/components/hooks/use-server-action';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { CheckboxField, FormError, TextAreaField, TextField } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { useT } from '@/i18n/client';
import type { AdminCategory } from '@/lib/api/schemas';
import { categoryFormSchema } from '@/lib/validation/schemas';
import { fieldErrorsFromIssues } from '@/lib/validation/field-errors';

interface TranslationRow {
  key: number;
  locale: string;
  name: string;
  description: string;
}

interface FormState {
  name: string;
  slug: string;
  description: string;
  iconKey: string;
  sortOrder: string;
  isActive: boolean;
  translations: TranslationRow[];
}

const slugify = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

function initialState(category?: AdminCategory | null): FormState {
  return {
    name: category?.name ?? '',
    slug: category?.slug ?? '',
    description: category?.description ?? '',
    iconKey: category?.iconKey ?? '',
    sortOrder: String(category?.sortOrder ?? 0),
    isActive: category?.isActive ?? true,
    translations: Object.entries(category?.translations ?? {}).map(([locale, v], key) => ({
      key,
      locale,
      name: v.name,
      description: v.description,
    })),
  };
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  category?: AdminCategory | null;
}

/** Create/edit form for a category, including per-locale translations. Validated with the same zod schema as the server. */
export function CategoryFormDialog(props: Props) {
  // Mounted only while open, so every opening starts from a clean form.
  return props.open ? <CategoryFormDialogForm {...props} /> : null;
}

function CategoryFormDialogForm({ open, onOpenChange, category }: Props) {
  const t = useT();
  const toast = useToast();
  const formId = useId();
  const editing = Boolean(category);
  const [state, setState] = useState<FormState>(() => initialState(category));
  const [slugTouched, setSlugTouched] = useState(editing);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const save = useServerAction(saveCategoryAction, toast, {
    successMessage: editing ? t('categories.toasts.updated') : t('categories.toasts.created'),
  });

  const patch = (next: Partial<FormState>) => setState((s) => ({ ...s, ...next }));
  const translate = (key: string) => t.dynamic(key, key);
  const rowPatch = (key: number, next: Partial<TranslationRow>) =>
    setState((s) => ({
      ...s,
      translations: s.translations.map((r) => (r.key === key ? { ...r, ...next } : r)),
    }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (save.pending) return;
    setFormError(null);

    const translations: Record<string, { name: string; description: string }> = {};
    const rowErrors: Record<string, string> = {};
    for (const row of state.translations) {
      const locale = row.locale.trim();
      if (!locale && !row.name.trim() && !row.description.trim()) continue;
      if (locale in translations)
        rowErrors[`row.${row.key}.locale`] = t('validation.invalidLocale');
      translations[locale] = { name: row.name, description: row.description };
    }

    const values = {
      name: state.name,
      slug: state.slug,
      description: state.description,
      iconKey: state.iconKey,
      sortOrder: state.sortOrder,
      isActive: state.isActive,
      translations,
    };
    const parsed = categoryFormSchema.safeParse(values);
    if (!parsed.success || Object.keys(rowErrors).length > 0) {
      const found = parsed.success ? {} : fieldErrorsFromIssues(parsed.error.issues, translate);
      for (const row of state.translations) {
        const base = `translations.${row.locale.trim()}`;
        if (found[base] || found[`${base}.name`])
          rowErrors[`row.${row.key}.name`] = found[`${base}.name`] ?? found[base]!;
        if (found[`${base}.description`])
          rowErrors[`row.${row.key}.description`] = found[`${base}.description`]!;
      }
      setErrors({ ...found, ...rowErrors });
      return;
    }

    setErrors({});
    const result = await save.run({ id: category?.id, values });
    if (result.ok) {
      onOpenChange(false);
    } else {
      setErrors(result.error.fieldErrors ?? {});
      setFormError(result.error.message);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => onOpenChange(false)}
      title={editing ? t('categories.editTitle') : t('categories.createTitle')}
      size="lg"
      locked={save.pending}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={save.pending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={save.pending}>
            {save.pending ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="space-y-4">
        {formError ? <FormError>{formError}</FormError> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t('categories.form.name')}
            value={state.name}
            required
            data-autofocus
            maxLength={60}
            error={errors.name}
            onChange={(e) =>
              patch({
                name: e.target.value,
                ...(slugTouched ? {} : { slug: slugify(e.target.value) }),
              })
            }
          />
          <TextField
            label={t('categories.form.slug')}
            help={t('categories.form.slugHelp')}
            value={state.slug}
            required
            maxLength={60}
            error={errors.slug}
            onChange={(e) => {
              setSlugTouched(true);
              patch({ slug: e.target.value });
            }}
          />
        </div>
        <TextAreaField
          label={t('categories.form.description')}
          value={state.description}
          maxLength={300}
          error={errors.description}
          onChange={(e) => patch({ description: e.target.value })}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t('categories.form.iconKey')}
            help={t('categories.form.iconKeyHelp')}
            value={state.iconKey}
            maxLength={40}
            error={errors.iconKey}
            onChange={(e) => patch({ iconKey: e.target.value })}
          />
          <TextField
            label={t('categories.form.sortOrder')}
            help={t('categories.form.sortOrderHelp')}
            type="number"
            min={0}
            max={9999}
            step={1}
            value={state.sortOrder}
            error={errors.sortOrder}
            onChange={(e) => patch({ sortOrder: e.target.value })}
          />
        </div>
        <CheckboxField
          label={t('categories.form.isActive')}
          checked={state.isActive}
          onChange={(e) => patch({ isActive: e.target.checked })}
        />

        <fieldset className="space-y-3 rounded-lg border border-line p-4">
          <legend className="px-1 text-sm font-semibold">
            {t('categories.form.translations')}
          </legend>
          <p className="text-xs text-muted">{t('categories.form.translationsHelp')}</p>
          {state.translations.map((row) => (
            <div
              key={row.key}
              className="grid gap-3 rounded-lg bg-subtle p-3 sm:grid-cols-[8rem_1fr_1fr_auto] sm:items-start"
            >
              <TextField
                label={t('categories.form.locale')}
                placeholder={t('categories.form.localePlaceholder')}
                value={row.locale}
                maxLength={6}
                error={errors[`row.${row.key}.locale`]}
                onChange={(e) => rowPatch(row.key, { locale: e.target.value })}
              />
              <TextField
                label={t('categories.form.translatedName', { locale: row.locale || '…' })}
                value={row.name}
                maxLength={60}
                error={errors[`row.${row.key}.name`]}
                onChange={(e) => rowPatch(row.key, { name: e.target.value })}
              />
              <TextField
                label={t('categories.form.translatedDescription', { locale: row.locale || '…' })}
                value={row.description}
                maxLength={300}
                error={errors[`row.${row.key}.description`]}
                onChange={(e) => rowPatch(row.key, { description: e.target.value })}
              />
              <Button
                size="sm"
                variant="ghost"
                className="sm:mt-6"
                aria-label={t('categories.form.removeTranslation', { locale: row.locale || '…' })}
                onClick={() =>
                  setState((s) => ({
                    ...s,
                    translations: s.translations.filter((r) => r.key !== row.key),
                  }))
                }
              >
                ✕
              </Button>
            </div>
          ))}
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              setState((s) => ({
                ...s,
                translations: [
                  ...s.translations,
                  {
                    key: Math.max(-1, ...s.translations.map((r) => r.key)) + 1,
                    locale: '',
                    name: '',
                    description: '',
                  },
                ],
              }))
            }
          >
            {t('categories.form.addTranslation')}
          </Button>
        </fieldset>
      </form>
    </Dialog>
  );
}
