'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AuthCard } from './AuthCard';
import { FormField } from './FormField';
import { Alert, SubmitButton } from './SubmitButton';
import { useAuthAction } from '@/hooks/use-auth-action';
import { resetPasswordAction } from '@/actions/auth';
import { passwordSchema } from '@/schemas/auth';
import styles from './auth.module.css';

export interface ResetPasswordPanelProps {
  /** Raw token from the ?token= query param, or null when absent. */
  token: string | null;
  /** Injected in tests; defaults to the real server action. */
  onReset?: (token: string, newPassword: string) => ReturnType<typeof resetPasswordAction>;
}

function validate(password: string): string | undefined {
  const check = passwordSchema.safeParse(password);
  return check.success ? undefined : check.error.issues[0]?.message;
}

/**
 * Password reset (task security requirement 1): the token sits in page state
 * but is consumed ONLY on explicit form submission via resetPasswordAction.
 * Without a token the page shows recovery guidance; it never reports token
 * state.
 */
export function ResetPasswordPanel({ token, onReset }: ResetPasswordPanelProps) {
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const { isPending, result, run } = useAuthAction();
  const reset = onReset ?? (async (raw: string, newPassword: string) =>
    resetPasswordAction({ token: raw, newPassword }));

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const error = validate(password);
    setFieldError(error);
    if (error) return;
    if (token === null) return; // unreachable here — the null-token branch renders instead
    await run(() => reset(token, password));
  }

  return (
    <AuthCard>
      <h1>Set a new password</h1>
      <p className={styles.lede}>Choose a strong password you haven&apos;t used elsewhere.</p>

      {result ? (
        <Alert variant={result.ok ? 'success' : 'error'}>
          {result.ok ? result.message : result.error}
        </Alert>
      ) : null}

      {result?.ok ? (
        <p className="alt-links">
          <Link href="/login">Go to sign in</Link>
        </p>
      ) : (
        <form onSubmit={handleSubmit} noValidate>
          <FormField
            id="password"
            label="New password"
            type="password"
            value={password}
            onChange={setPassword}
            error={fieldError}
            hint="At least 8 characters, with a letter and a number."
            autoComplete="new-password"
            disabled={isPending}
          />
          <SubmitButton isPending={isPending} pendingLabel="Updating…">
            Update password
          </SubmitButton>
        </form>
      )}
    </AuthCard>
  );
}

/** Renders recovery guidance instead of the form when no token is present. */
export function ResetPasswordMissingToken() {
  return (
    <AuthCard>
      <h1>Set a new password</h1>
      <Alert variant="info">
        This link is missing its reset code. Open the newest password-reset email from Credora
        and follow the link inside it.
      </Alert>
      <p className="alt-links">
        <Link href="/forgot-password">Request a new reset link</Link>
      </p>
    </AuthCard>
  );
}
