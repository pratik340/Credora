'use client';

import { useEffect, useState } from 'react';
import { signIn } from 'next-auth/react';
import { AuthCard } from '@/components/auth/AuthCard';
import { FormField } from '@/components/auth/FormField';
import { Alert, SubmitButton } from '@/components/auth/SubmitButton';
import { emailSchema } from '@/schemas/auth';
import styles from '@/components/auth/auth.module.css';

type LoginOutcome = { kind: 'idle' } | { kind: 'error'; message: string };

/**
 * Error message contract (task security requirement 4): every failure —
 * wrong password, unknown account, unverified email — collapses into one
 * generic message, so the UI never reveals whether an account exists. The
 * verification hint below is STATIC: it states the product rule, never
 * account state.
 */
const GENERIC_ERROR =
  'Incorrect email or password. Please check your details and try again.';
const VERIFICATION_HINT =
  'Emails must be verified before you can sign in — check your inbox for the verification link.';

function validate(email: string, password: string): { email?: string; password?: string } {
  const emailCheck = emailSchema.safeParse(email);
  return {
    email: emailCheck.success ? undefined : emailCheck.error.issues[0]?.message,
    password: password ? undefined : 'Enter your password',
  };
}

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [isPending, setIsPending] = useState(false);
  const [outcome, setOutcome] = useState<LoginOutcome>({ kind: 'idle' });
  // Credential-in-URL guard: this form only works under React (next-auth
  // client signIn), so its controls stay DISABLED until hydration completes.
  // Pre-hydration the SSR markup has no enabled submit control, so a native
  // submission (Enter key, autofill) can never send credentials anywhere —
  // the historic GET /login?email=…&password=… leak is unreachable.
  const [isReady, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Defense in depth for anything that slips past the disabled controls.
    if (!isReady) return;

    const errors = validate(email, password);
    setFieldErrors(errors);
    if (errors.email || errors.password) return;

    setIsPending(true);
    try {
      // next-auth v4 Credentials sign-in; redirect: false keeps the flow on
      // this page so errors render inline without leaking account state.
      const res = await signIn('credentials', { email, password, redirect: false });
      if (res?.error) {
        setOutcome({ kind: 'error', message: GENERIC_ERROR });
      } else if (res?.ok) {
        window.location.href = '/';
      }
    } catch {
      // Network and 5xx failures render the same generic message — no new signal.
      setOutcome({ kind: 'error', message: 'Something went wrong. Please try again.' });
    } finally {
      setIsPending(false);
    }
  }

  return (
    <AuthCard>
      <h1>Sign in</h1>
      <p className={styles.lede}>Welcome back to Credora.</p>

      {outcome.kind === 'error' ? <Alert variant="error">{outcome.message}</Alert> : null}

      <form onSubmit={handleSubmit} noValidate>
        <FormField
          id="email"
          label="Email"
          type="email"
          value={email}
          onChange={setEmail}
          error={fieldErrors.email}
          autoComplete="email"
          disabled={isPending || !isReady}
        />
        <FormField
          id="password"
          label="Password"
          type="password"
          value={password}
          onChange={setPassword}
          error={fieldErrors.password}
          autoComplete="current-password"
          disabled={isPending || !isReady}
        />
        <SubmitButton isPending={isPending} pendingLabel="Signing in…" disabled={!isReady}>
          Sign in
        </SubmitButton>
      </form>

      <p className="hint">{VERIFICATION_HINT}</p>

      <p className="alt-links">
        <a href="/forgot-password">Forgot your password?</a>
      </p>
      <p className="alt-links">
        New to Credora? <a href="/register">Create an account</a>
      </p>
    </AuthCard>
  );
}
