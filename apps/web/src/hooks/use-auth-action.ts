'use client';

import { useCallback, useState } from 'react';

/**
 * Shape returned by every auth server action (src/actions/auth.ts).
 * Declared here — not imported from the 'use server' module — so client
 * code never pulls server-only code into the bundle.
 */
export type AuthActionResult =
  | { ok: true; message: string }
  | { ok: false; error: string; retryAfterMs?: number };

export type AuthAction = () => Promise<AuthActionResult>;

export interface UseAuthActionResult {
  isPending: boolean;
  result: AuthActionResult | null;
  /** Runs one auth action, tracking pending state and its result. */
  run: (action: AuthAction) => Promise<AuthActionResult>;
  reset: () => void;
}

/** Shown when the action itself rejects (network failure, server crash). */
const UNEXPECTED_ERROR_MESSAGE =
  'Something went wrong. Please try again in a little while.';

/** Shared pending/result state for auth forms backed by server actions. */
export function useAuthAction(): UseAuthActionResult {
  const [isPending, setIsPending] = useState(false);
  const [result, setResult] = useState<AuthActionResult | null>(null);

  const run = useCallback(async (action: AuthAction): Promise<AuthActionResult> => {
    setIsPending(true);
    try {
      const outcome = await action();
      setResult(outcome);
      return outcome;
    } catch {
      // Rejected action (network failure, server error): surface a generic,
      // visible failure — never the raw error, which could leak server
      // details. No automatic retry.
      const outcome: AuthActionResult = { ok: false, error: UNEXPECTED_ERROR_MESSAGE };
      setResult(outcome);
      return outcome;
    } finally {
      setIsPending(false);
    }
  }, []);

  const reset = useCallback(() => setResult(null), []);

  return { isPending, result, run, reset };
}
