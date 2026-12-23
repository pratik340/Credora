'use client';

import type { CSSProperties } from 'react';

/**
 * Global error boundary (App Router `global-error.tsx`). Fires only when the
 * ROOT LAYOUT itself fails, so it must render its own `<html>` and `<body>`
 * (a Next.js root error-boundary requirement) and cannot rely on
 * `globals.css`, the root layout's chrome, or any loaded stylesheet — the
 * styling below is deliberately self-contained inline CSS.
 *
 * Deliberately minimal: the caught error is never rendered or described (no
 * message, stack, digest, or database detail), and no support destination is
 * rendered here — a root-layout failure means nothing else on the page can be
 * trusted, so the only action offered is a safe retry.
 */

const pageStyle: CSSProperties = {
  fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  color: '#1a1a1a',
  background: '#fafafa',
  minHeight: '100vh',
  margin: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '2rem',
};

const cardStyle: CSSProperties = {
  maxWidth: '32rem',
  padding: '1.5rem',
  border: '1px solid #f5c6cb',
  borderRadius: '8px',
  background: '#fdecea',
  color: '#a4262c',
};

const buttonStyle: CSSProperties = {
  marginTop: '0.75rem',
  padding: '0.6rem 1.25rem',
  fontSize: '1rem',
  border: '1px solid #a4262c',
  borderRadius: '8px',
  background: '#a4262c',
  color: '#ffffff',
  cursor: 'pointer',
};

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body style={pageStyle}>
        <main style={cardStyle} role="alert" aria-labelledby="global-error-heading">
          <h1 id="global-error-heading" style={{ marginTop: 0 }}>
            Something went wrong
          </h1>
          <p style={{ margin: 0 }}>
            An unexpected error occurred. You can try again.
          </p>
          <button type="button" style={buttonStyle} onClick={reset}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
