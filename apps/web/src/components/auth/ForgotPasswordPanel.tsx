'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AuthCard } from './AuthCard';
import { FormField } from './FormField';
import { Alert, SubmitButton } from './SubmitButton';
import { requestPasswordResetAction } from '@/actions/auth';
import { emailSchema } from '@/schemas/auth';

export interface ForgotPasswordPanelProps {
  /** Injected in tests; defaults to the real server action. */
  onRequestReset?: (input: { email: string }) => Promise<
    { ok: true; message: string } | { ok: false; error: string; retryAfterMs?: number }
  >;
}

/**
 * Forgot-password: the response is generic whether or not the account
 * exists (no account enumeration, task security requirement 4). Field-level
 * validation uses the shared emailSchema.
 */
export function ForgotPasswordPanel({ onRequestReset }: ForgotPasswordPanelProps) {
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [outcome, setOutcome] = useState<Awaited<ReturnType<typeof requestPasswordResetAction>> | null>(
    null,
  );
  const [isPending, setIsPending] = useState(false);
  const requestReset = onRequestReset ?? requestPasswordResetAction;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message);
      return;
    }
    setFieldError(undefined);
    setIsPending(true);
    try {
      setOutcome(await requestReset({ email: parsed.data }));
    } finally {
      setIsPending(false);
    }
  }

  return (
    <AuthCard>
      <h1>Reset your password</h1>
      <p className="lede">Enter your email and we&apos;ll send you a reset link.</p>

      {outcome ? (
        <Alert variant={outcome.ok ? 'success' : 'error'}>
          {outcome.ok ? outcome.message : outcome.error}
        </Alert>
      ) : null}

      {outcome?.ok ? null : (
        <form onSubmit={handleSubmit} noValidate>
          <FormField
            id="email"
            label="Email"
            type="email"
            value={email}
            onChange={setEmail}
            error={fieldError}
            autoComplete="email"
            disabled={isPending}
          />
          <SubmitButton isPending={isPending} pendingLabel="Sending…">
            Send reset link
          </SubmitButton>
        </form>
      )}

      <p className="alt-links">
        <Link href="/login">Back to sign in</Link>
      </p>
    </AuthCard>
  );
}
