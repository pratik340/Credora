import { supportContactHref } from '@/lib/support';

/**
 * App Router `not-found.tsx` — the branded 404 for every unmatched route.
 * Server-rendered (no client directive needed), so the existing server-side
 * support contract in `lib/support.ts` applies directly: the support link is
 * rendered ONLY when SUPPORT_CONTACT_URL is configured and valid (https:
 * or mailto:), and hidden otherwise — never a dead or unsafe href.
 */
export default function NotFound() {
  const supportHref = supportContactHref();

  return (
    <section className="alert alert-info" role="status" aria-labelledby="not-found-heading">
      <h1 id="not-found-heading">Page not found</h1>
      <p>The page you are looking for does not exist or has moved.</p>
      <p className="muted">
        <a href="/">Go to the home page</a> or <a href="/login">sign in</a>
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
