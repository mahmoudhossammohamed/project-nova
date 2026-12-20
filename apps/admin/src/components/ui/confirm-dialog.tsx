'use client';

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useT } from '@/i18n/client';
import type { ActionResult } from '@/lib/actions/types';
import { Button } from './button';
import { Dialog } from './dialog';
import { FormError, TextAreaField } from './form';

export interface ReasonConfig {
  label?: string;
  help?: string;
  placeholder?: string;
  /** When true the dialog refuses to submit an empty/short reason. */
  required: boolean;
  minLength?: number;
  maxLength?: number;
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  /** Renders a reason textarea; `required` blocks submission until filled. */
  reason?: ReasonConfig;
  /** Extra fields (rendered above the reason). */
  children?: ReactNode;
  /** Return false to block submission (extra fields invalid). */
  beforeConfirm?: () => boolean;
  /** Performs the action; resolve with an `ActionResult` so errors are shown inline. */
  onConfirm: (input: { reason: string }) => Promise<ActionResult<unknown>>;
  size?: 'sm' | 'md';
}

/** Confirmation modal with an optional (required) reason; keeps itself open and shows the error on failure. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  // Mounted only while open, so every opening starts from a clean form.
  return props.open ? <ConfirmDialogForm {...props} /> : null;
}

function ConfirmDialogForm({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  tone = 'primary',
  reason,
  children,
  beforeConfirm,
  onConfirm,
  size = 'md',
}: ConfirmDialogProps) {
  const t = useT();
  const formId = useId();
  const [reasonText, setReasonText] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const minLength = reason?.minLength ?? 3;
  const maxLength = reason?.maxLength ?? 500;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const trimmed = reasonText.trim();
    if (reason) {
      if (reason.required && trimmed.length < minLength) {
        setReasonError(t('validation.reasonMin'));
        return;
      }
      if (trimmed.length > maxLength) {
        setReasonError(t('validation.reasonMax'));
        return;
      }
    }
    if (beforeConfirm && !beforeConfirm()) return;

    setReasonError(null);
    setFormError(null);
    setSubmitting(true);
    try {
      const result = await onConfirm({ reason: trimmed });
      if (result.ok) {
        onOpenChange(false);
      } else {
        setReasonError(result.error.fieldErrors?.reason ?? null);
        setFormError(result.error.message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => onOpenChange(false)}
      title={title}
      description={description}
      size={size}
      locked={submitting}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={submitting}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="space-y-4">
        {formError ? <FormError>{formError}</FormError> : null}
        {children}
        {reason ? (
          <TextAreaField
            label={reason.label ?? t('common.reason')}
            help={reason.help}
            placeholder={reason.placeholder}
            value={reasonText}
            onChange={(e) => setReasonText(e.target.value)}
            error={reasonError}
            required={reason.required}
            data-autofocus
          />
        ) : null}
      </form>
    </Dialog>
  );
}
