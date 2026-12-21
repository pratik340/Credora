'use client';

import Link from 'next/link';
import { AuthCard } from './AuthCard';
import { Alert, SubmitButton } from './SubmitButton';
import { useAuthAction } from '@/hooks/use-auth-action';
import { verifyEmailAction } from '@/actions/auth';
import type { AuthActionResult } from '@/hooks/use-auth-action';
import styles from './auth.module.css';

export interface VerifyEmailPanelProps {
  /** Raw token from the ?token= query param, or null when absent. */
  token: string | null;
  /** Injected in tests; defaults to the real server action. */
  onVerify?: (token: string) => Promise<AuthActionResult>;
}

/**
 * Email-verification CONFIRMATION GATE (task security requirement 1): the
 * token is read from the URL but consumed ONLY when the user clicks the
 * button — never on render, never on GET. Without a token the page shows
 * recovery guidance instead; it never reports token state.
 */
export function VerifyEmailPanel({ token, onVerify }: VerifyEmailPanelProps) {
  const { isPending, result, run } = useAuthAction();
  const verify = onVerify ?? ((raw: string) => verifyEmailAction(raw));

  if (token === null) {
    return (
      <AuthCard>
        <h1>Verify your email</h1>
        <Alert variant="info">
          This link is missing its verification code. Open the newest verification email from
          Credora and follow the link inside it.
        </Alert>
        <p className="alt-links">
          <Link href="/login">Back to sign in</Link>
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard>
      <h1>Verify your email</h1>
      <p className={styles.lede}>Confirm this email address belongs to you.</p>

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
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => verify(token));
          }}
        >
          <SubmitButton isPending={isPending} pendingLabel="Verifying…">
            Verify my email
          </SubmitButton>
        </form>
      )}
    </AuthCard>
  );
}
