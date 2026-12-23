'use client';

import { useEffect, useState } from 'react';
import { AuthCard } from '@/components/auth/AuthCard';
import { FormField } from '@/components/auth/FormField';
import { Alert, SubmitButton } from '@/components/auth/SubmitButton';
import { useAuthAction } from '@/hooks/use-auth-action';
import styles from '@/components/auth/auth.module.css';
import { registerAction } from '@/actions/auth';
import { emailSchema, passwordSchema } from '@/schemas/auth';

/**
 * Client-side validation reuses the SAME Zod schemas the server enforces,
 * so the two never drift. Server failures render through the shared alert;
 * field-level problems render inline next to their input.
 */
function validate(email: string, password: string): { email?: string; password?: string } {
  const emailCheck = emailSchema.safeParse(email);
  const passwordCheck = passwordSchema.safeParse(password);
  return {
    email: emailCheck.success ? undefined : emailCheck.error.issues[0]?.message,
    password: passwordCheck.success ? undefined : passwordCheck.error.issues[0]?.message,
  };
}

export default function RegisterPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const { isPending, result, run } = useAuthAction();
  // Credential-in-URL guard: this form only works under React (server
  // action), so its controls stay DISABLED until hydration completes.
  // Pre-hydration the SSR markup has no enabled submit control, so a native
  // submission (Enter key, autofill) can never send credentials anywhere —
  // the historic GET /register?email=…&password=… leak is unreachable.
  const [isReady, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  // Consent gate (P5): the notice is presented BEFORE consent is recorded —
  // the checkbox is the affirmative act, and the action carries it explicitly.
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [consentError, setConsentError] = useState<string | undefined>(undefined);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Defense in depth for anything that slips past the disabled controls.
    if (!isReady) return;
    const errors = validate(email, password);
    setFieldErrors(errors);
    // Consent is validated client-side for immediate feedback AND enforced
    // again by the Zod schema on the server — the UI can never be the only gate.
    if (!acceptedTerms) {
      setConsentError('Please accept the Terms and privacy notice to continue.');
    } else {
      setConsentError(undefined);
    }
    if (errors.email || errors.password || !acceptedTerms) return;
    await run(() => registerAction({ email, password, acceptedTerms }));
  }

  return (
    <AuthCard>
      <h1>Create your account</h1>
      <p className={styles.lede}>Start understanding your credit health.</p>

      {result ? (
        <Alert variant={result.ok ? 'success' : 'error'}>
          {result.ok ? result.message : result.error}
        </Alert>
      ) : null}

      {result?.ok ? (
        <p className="alt-links">
          Go to <a href="/login">sign in</a> — but check your inbox first: the link we sent
          verifies this address.
        </p>
      ) : (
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
            hint="At least 8 characters, with a letter and a number."
            autoComplete="new-password"
            disabled={isPending || !isReady}
          />
          <div className="form-field consent-field">
            <p className="consent-notice" id="consent-notice">
              Before you continue: read how Credora handles your data and the rules for using it.
            </p>
            <div className="consent-row">
              <input
                id="acceptedTerms"
                name="acceptedTerms"
                type="checkbox"
                checked={acceptedTerms}
                onChange={(event) => {
                  setAcceptedTerms(event.target.checked);
                  if (event.target.checked) setConsentError(undefined);
                }}
                aria-describedby={consentError ? 'acceptedTerms-error' : 'consent-notice'}
                aria-invalid={consentError ? true : undefined}
                disabled={isPending || !isReady}
              />
              <label htmlFor="acceptedTerms">
                I agree to the <a href="/terms">Terms of use</a> and the{' '}
                <a href="/privacy">privacy notice</a>.
              </label>
            </div>
            {consentError ? (
              <p className="field-error" id="acceptedTerms-error" role="alert">
                {consentError}
              </p>
            ) : null}
          </div>
          <SubmitButton isPending={isPending} pendingLabel="Creating account…" disabled={!isReady}>
            Create account
          </SubmitButton>
        </form>
      )}

      <p className="alt-links">
        Already have an account? <a href="/login">Sign in</a>
      </p>
    </AuthCard>
  );
}
