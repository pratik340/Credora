/**
 * Accessible form field: a visible label tied to the input by id, an
 * inline field-level validation message, and a description slot for
 * constraints (e.g. password policy). Validation errors render here —
 * not in the shared alert — so the constraint sits next to its input.
 */
export interface FormFieldProps {
  id: string;
  label: string;
  type?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  /** Constraint hint shown under the input, styled separately from errors. */
  hint?: string;
  autoComplete?: string;
  required?: boolean;
  disabled?: boolean;
}

export function FormField({
  id,
  label,
  type = 'text',
  name,
  value,
  onChange,
  error,
  hint,
  autoComplete,
  required = true,
  disabled = false,
}: FormFieldProps) {
  const errorId = error ? `${id}-error` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="form-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={name ?? id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        autoComplete={autoComplete}
        required={required}
        disabled={disabled}
      />
      {hint ? (
        <p className="field-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field-error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
