'use client';

import { useId, useMemo, useState, type FormEvent } from 'react';
import { saveRuleAction } from '@/actions/moderation';
import { useServerAction } from '@/components/hooks/use-server-action';
import { useEnumLabel } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import {
  CheckboxField,
  FormError,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import {
  RULE_ACTIONS,
  RULE_APPLIES_TO,
  RULE_TYPES,
  type RuleAction,
  type RuleAppliesTo,
  type RuleType,
} from '@/lib/api/enums';
import type { ModerationRuleView } from '@/lib/api/schemas';
import { previewRuleMatch } from '@/lib/moderation/rule-test';
import { fieldErrorsFromIssues } from '@/lib/validation/field-errors';
import { ruleFormSchema, validateRegexPattern } from '@/lib/validation/schemas';
import { useT } from '@/i18n/client';

interface RuleState {
  name: string;
  type: RuleType;
  pattern: string;
  appliesTo: RuleAppliesTo[];
  action: RuleAction;
  severity: string;
  isActive: boolean;
}

function initial(rule?: ModerationRuleView | null): RuleState {
  return {
    name: rule?.name ?? '',
    type: rule?.type ?? 'KEYWORD',
    pattern: rule?.pattern ?? '',
    appliesTo: ((rule?.appliesTo ?? ['CAPTION', 'COMMENT']) as string[]).filter(
      (v): v is RuleAppliesTo => (RULE_APPLIES_TO as readonly string[]).includes(v),
    ),
    action: rule?.action ?? 'FLAG',
    severity: String(rule?.severity ?? 3),
    isActive: rule?.isActive ?? true,
  };
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rule?: ModerationRuleView | null;
}

/** Create/edit form for a moderation rule with live regex validation and a sample-text tester. */
export function RuleFormDialog(props: Props) {
  // Mounted only while open, so every opening starts from a clean form.
  return props.open ? <RuleFormDialogForm {...props} /> : null;
}

function RuleFormDialogForm({ open, onOpenChange, rule }: Props) {
  const t = useT();
  const toast = useToast();
  const label = useEnumLabel();
  const formId = useId();
  const editing = Boolean(rule);
  const [state, setState] = useState<RuleState>(() => initial(rule));
  const [sample, setSample] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const save = useServerAction(saveRuleAction, toast, {
    successMessage: editing ? t('rules.toasts.updated') : t('rules.toasts.created'),
  });

  const patch = (next: Partial<RuleState>) => setState((s) => ({ ...s, ...next }));
  const translate = (key: string) => t.dynamic(key, key);

  const liveRegexProblem = useMemo(
    () =>
      state.type === 'REGEX' && state.pattern.trim()
        ? validateRegexPattern(state.pattern.trim())
        : null,
    [state.type, state.pattern],
  );
  const patternHelp =
    state.type === 'REGEX'
      ? t('rules.form.patternRegex')
      : state.type === 'LINK_DOMAIN'
        ? t('rules.form.patternDomain')
        : t('rules.form.patternKeyword');
  const showTester =
    sample.trim().length > 0 && state.pattern.trim().length > 0 && !liveRegexProblem;
  const matches = showTester && previewRuleMatch(state.type, state.pattern, sample);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (save.pending) return;
    setFormError(null);
    const parsed = ruleFormSchema.safeParse(state);
    if (!parsed.success) {
      setErrors(fieldErrorsFromIssues(parsed.error.issues, translate));
      return;
    }
    setErrors({});
    const result = await save.run({ id: rule?.id, values: state });
    if (result.ok) {
      onOpenChange(false);
    } else {
      setErrors(result.error.fieldErrors ?? {});
      setFormError(result.error.message);
    }
  }

  const patternError =
    errors.pattern ?? (liveRegexProblem ? translate(liveRegexProblem) : undefined);

  return (
    <Dialog
      open={open}
      onClose={() => onOpenChange(false)}
      title={editing ? t('rules.editTitle') : t('rules.createTitle')}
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
        <TextField
          label={t('rules.form.name')}
          value={state.name}
          required
          maxLength={80}
          data-autofocus
          error={errors.name}
          onChange={(e) => patch({ name: e.target.value })}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label={t('rules.form.type')}
            value={state.type}
            error={errors.type}
            onChange={(e) => patch({ type: e.target.value as RuleType })}
            options={RULE_TYPES.map((v) => ({ value: v, label: label('ruleType', v) }))}
          />
          <SelectField
            label={t('rules.form.action')}
            help={t('rules.form.actionHelp')}
            value={state.action}
            error={errors.action}
            onChange={(e) => patch({ action: e.target.value as RuleAction })}
            options={RULE_ACTIONS.map((v) => ({ value: v, label: label('ruleAction', v) }))}
          />
        </div>
        <TextField
          label={t('rules.form.pattern')}
          help={patternHelp}
          value={state.pattern}
          required
          maxLength={300}
          spellCheck={false}
          autoComplete="off"
          className={state.type === 'REGEX' ? 'font-mono' : undefined}
          error={patternError}
          onChange={(e) => patch({ pattern: e.target.value })}
        />
        {state.type === 'REGEX' && state.pattern.trim() && !liveRegexProblem ? (
          <p className="-mt-2 text-xs font-medium text-ok" role="status">
            {t('rules.form.regexOk')}
          </p>
        ) : null}

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('rules.form.appliesTo')}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {RULE_APPLIES_TO.map((v) => (
              <CheckboxField
                key={v}
                label={label('appliesTo', v)}
                checked={state.appliesTo.includes(v)}
                onChange={(e) =>
                  patch({
                    appliesTo: e.target.checked
                      ? [...state.appliesTo, v]
                      : state.appliesTo.filter((x) => x !== v),
                  })
                }
              />
            ))}
          </div>
          {errors.appliesTo ? (
            <p role="alert" className="text-xs font-medium text-bad">
              {errors.appliesTo}
            </p>
          ) : null}
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t('rules.form.severity')}
            type="number"
            min={1}
            max={10}
            step={1}
            value={state.severity}
            error={errors.severity}
            onChange={(e) => patch({ severity: e.target.value })}
          />
          <div className="sm:pt-7">
            <CheckboxField
              label={t('rules.form.isActive')}
              checked={state.isActive}
              onChange={(e) => patch({ isActive: e.target.checked })}
            />
          </div>
        </div>

        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-medium">{t('rules.form.test')}</summary>
          <div className="mt-3 space-y-2">
            <TextAreaField
              label={t('rules.form.test')}
              labelHidden
              rows={3}
              placeholder={t('rules.form.testPlaceholder')}
              value={sample}
              onChange={(e) => setSample(e.target.value)}
            />
            {showTester ? (
              <p
                role="status"
                className={matches ? 'text-sm font-medium text-warn' : 'text-sm text-muted'}
              >
                {matches ? t('rules.form.testMatch') : t('rules.form.testNoMatch')}
              </p>
            ) : null}
          </div>
        </details>
      </form>
    </Dialog>
  );
}
