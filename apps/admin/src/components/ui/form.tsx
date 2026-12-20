import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface FieldControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

const controlBase =
  'block w-full rounded-md border border-line bg-surface px-3 text-sm text-fg placeholder:text-muted/70 disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-bad';

export const inputClasses = cn(controlBase, 'h-10');

/** Label + control + help/error wiring (`aria-describedby`, `aria-invalid`). */
export function FormField({
  label,
  help,
  error,
  required,
  className,
  children,
  labelHidden,
}: {
  label: string;
  help?: ReactNode;
  error?: string | null;
  required?: boolean;
  className?: string;
  labelHidden?: boolean;
  children: (props: FieldControlProps) => ReactNode;
}) {
  const id = useId();
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, helpId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className={cn('block text-sm font-medium', labelHidden && 'sr-only')}>
        {label}
        {required ? (
          <span aria-hidden="true" className="ms-0.5 text-bad">
            *
          </span>
        ) : null}
      </label>
      {children({
        id,
        'aria-describedby': describedBy,
        ...(error ? { 'aria-invalid': true as const } : {}),
      })}
      {help ? (
        <p id={helpId} className="text-xs text-muted">
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type FieldWrapperProps = {
  label: string;
  help?: ReactNode;
  error?: string | null;
  labelHidden?: boolean;
  fieldClassName?: string;
};

export function TextField({
  label,
  help,
  error,
  labelHidden,
  fieldClassName,
  className,
  required,
  ...rest
}: FieldWrapperProps & Omit<ComponentProps<'input'>, 'id'>) {
  return (
    <FormField
      label={label}
      help={help}
      error={error}
      required={required}
      labelHidden={labelHidden}
      className={fieldClassName}
    >
      {(a11y) => (
        <input {...a11y} required={required} className={cn(inputClasses, className)} {...rest} />
      )}
    </FormField>
  );
}

export function TextAreaField({
  label,
  help,
  error,
  labelHidden,
  fieldClassName,
  className,
  required,
  ...rest
}: FieldWrapperProps & Omit<ComponentProps<'textarea'>, 'id'>) {
  return (
    <FormField
      label={label}
      help={help}
      error={error}
      required={required}
      labelHidden={labelHidden}
      className={fieldClassName}
    >
      {(a11y) => (
        <textarea
          rows={3}
          {...a11y}
          required={required}
          className={cn(controlBase, 'min-h-20 py-2', className)}
          {...rest}
        />
      )}
    </FormField>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export function SelectField({
  label,
  help,
  error,
  labelHidden,
  fieldClassName,
  className,
  options,
  placeholder,
  required,
  ...rest
}: FieldWrapperProps &
  Omit<ComponentProps<'select'>, 'id' | 'children'> & {
    options: readonly SelectOption[];
    /** Label of the empty option (renders an option with value ""). */
    placeholder?: string;
  }) {
  return (
    <FormField
      label={label}
      help={help}
      error={error}
      required={required}
      labelHidden={labelHidden}
      className={fieldClassName}
    >
      {(a11y) => (
        <select
          {...a11y}
          required={required}
          className={cn(inputClasses, 'pe-8', className)}
          {...rest}
        >
          {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </FormField>
  );
}

export function CheckboxField({
  label,
  help,
  error,
  className,
  ...rest
}: Omit<FieldWrapperProps, 'labelHidden' | 'fieldClassName'> &
  Omit<ComponentProps<'input'>, 'id' | 'type'>) {
  const id = useId();
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className={cn('space-y-1', className)}>
      <div className="flex items-start gap-2.5">
        <input
          id={id}
          type="checkbox"
          aria-describedby={[errorId, helpId].filter(Boolean).join(' ') || undefined}
          aria-invalid={error ? true : undefined}
          className="mt-0.5 size-4 shrink-0 rounded border-line accent-[var(--brand)]"
          {...rest}
        />
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
      </div>
      {help ? (
        <p id={helpId} className="ps-6.5 text-xs text-muted">
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="ps-6.5 text-xs font-medium text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Toggle switch (role="switch"); controlled through `checked`/`onCheckedChange`. */
export function Switch({
  checked,
  onCheckedChange,
  label,
  disabled,
  id,
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-55',
        checked ? 'bg-brand' : 'bg-line',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'inline-block size-4.5 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-5.5 rtl:-translate-x-5.5' : 'translate-x-0.5 rtl:-translate-x-0.5',
        )}
      />
    </button>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-bad/30 bg-bad-soft px-3 py-2 text-sm text-bad"
    >
      {children}
    </div>
  );
}
