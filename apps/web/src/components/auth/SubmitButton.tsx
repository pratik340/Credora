'use client';

import { useId } from 'react';

export interface SubmitButtonProps {
  children: React.ReactNode;
  isPending: boolean;
  pendingLabel?: string;
  disabled?: boolean;
}

/** Single submit control for every auth form — pending state in one place. */
export function SubmitButton({
  children,
  isPending,
  pendingLabel = 'Working…',
  disabled = false,
}: SubmitButtonProps) {
  return (
    <button type="submit" disabled={isPending || disabled} aria-busy={isPending || undefined}>
      {isPending ? pendingLabel : children}
    </button>
  );
}

export interface AlertProps {
  /** Visual and semantic variant; `info` renders as a status region. */
  variant: 'success' | 'error' | 'info';
  children: React.ReactNode;
  id?: string;
}

/** Shared alert for action results. Success/info are polite regions; errors assert. */
export function Alert({ variant, children, id }: AlertProps) {
  const autoId = useId();
  const alertId = id ?? autoId;
  if (variant === 'error') {
    return (
      <div className={`alert alert-${variant}`} id={alertId} role="alert">
        {children}
      </div>
    );
  }
  return (
    <div
      className={`alert alert-${variant}`}
      id={alertId}
      role="status"
      aria-live="polite"
      tabIndex={-1}
    >
      {children}
    </div>
  );
}
