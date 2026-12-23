'use client';

import { useEffect } from 'react';

/**
 * Route-segment error boundary (App Router `error.tsx`). Catches render-time
 * failures the in-page try/catch pattern cannot reach (layout errors, throws
 * outside the guarded fetches) and renders Credora's styled error state.
 *
 * The caught error is NEVER rendered and NEVER described: no message, stack,
 * digest, or database detail can reach the user. It is logged to the server
 * console (and the visitor's own browser console) for diagnostics only — the
 * same rule the dashboard's snapshot-capture failure follows.
 *
 * Support contact: the value reaches this client bundle through the
 * `env` mapping in `next.config.mjs` (Next.js does not inline server env vars
 * into client bundles on its own). The value is validated with the same
 * allowlist rule as `supportContactHref()` in `apps/web/src/lib/support.ts`
 * (https:/mailto: only) and the link is hidden when unset or invalid — never a
 * dead or unsafe href.
 */

/** Mirrors the allowlist in lib/support.ts; kept local because this module
 * must stay client-side and lib/support.ts is a server-render contract. */
function buildTimeSupportHref(): string | null {
  const raw = process.env.SUPPORT_CONTACT_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'mailto:') return null;
    if (url.protocol === 'mailto:' && !url.pathname.trim()) return null;
    return raw;
  } catch {
    return null;
  }
}

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const supportHref = buildTimeSupportHref();

  return (
    <section className="alert alert-error" role="alert" aria-labelledby="app-error-heading">
      <h1 id="app-error-heading">Something went wrong</h1>
      <p>An unexpected error occurred while loading this page. You can try again.</p>
      <p>
        <button type="button" className="cta" onClick={reset}>
          Try again
        </button>
      </p>
      <p className="muted">
        <a href="/">Go to the home page</a>
        {supportHref ? (
          <>
            {' '}or <a href={supportHref}>contact our support team</a>
          </>
        ) : null}
        .
      </p>
    </section>
  );
}
