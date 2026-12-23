'use client';

import { useId, useState } from 'react';
import { signOut } from 'next-auth/react';
import { deleteMyDataAction } from '@/actions/data-rights';

/**
 * Delete-my-data control (DPDP erasure): password re-entry plus an explicit
 * confirmation checkbox before the destructive action. On success the user
 * is told what happened, then signed out — the deleted account's JWT fails
 * the stale-session check on its next request anyway.
 */
export default function DeleteDataForm() {
  const passwordId = useId();
  const confirmId = useId();
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed || isPending) return;
    setIsPending(true);
    setError(null);
    try {
      const result = await deleteMyDataAction({ password });
      if (result.ok) {
        setDone(true);
        // Let the confirmation be read before the sign-out redirect.
        setTimeout(() => signOut({ callbackUrl: '/' }), 4000);
      } else {
        setError(result.error);
      }
    } catch {
      setError('Something went wrong. Nothing was deleted — please try again.');
    } finally {
      setIsPending(false);
    }
  }

  if (done) {
    return (
      <p className="alert alert-success" role="status">
        All of your data has been permanently deleted. You will be signed out shortly.
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit}>
      {error ? (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="form-field">
        <label htmlFor={passwordId}>Your password</label>
        <input
          id={passwordId}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          aria-describedby={`${passwordId}-hint`}
        />
        <p className="field-hint" id={`${passwordId}-hint`}>
          Re-enter your password to confirm it is really you.
        </p>
      </div>
      <div className="form-field">
        <input
          id={confirmId}
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        <label htmlFor={confirmId}>
          I understand this permanently deletes my account and all of my data, and cannot be
          undone.
        </label>
      </div>
      <button type="submit" className="link-button" disabled={!confirmed || isPending}>
        {isPending ? 'Deleting…' : 'Permanently delete my data'}
      </button>
    </form>
  );
}
