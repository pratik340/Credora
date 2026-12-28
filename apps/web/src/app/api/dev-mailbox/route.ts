import { createHash, timingSafeEqual } from 'node:crypto';
import { devMailbox } from '@/lib/mail/dev-mailbox';

/**
 * GET /api/dev-mailbox — development-only retrieval surface for emails the
 * dev adapter captured (see src/lib/mail/dev-mailbox.ts).
 *
 * Authorization is fail-closed on three gates, and every failing gate returns
 * the SAME generic 404 — no signal that the endpoint, the mailbox, or any
 * registration exists:
 * 1. Explicit development mode (NODE_ENV === 'development').
 * 2. A non-empty DEV_MAILBOX_TOKEN configured in the environment.
 * 3. A matching bearer token (Authorization: Bearer …) — constant-time
 *    comparison via SHA-256 digests; query strings are deliberately not
 *    accepted so the key can never land in access logs.
 *
 * The response carries the captured token-bearing links and is marked
 * no-store: it is a testing affordance for the developer holding the env
 * token, never a browser-cacheable or public surface. Nothing here runs in
 * production — the mailbox capture itself is a no-op outside development.
 */
export const dynamic = 'force-dynamic';

function notFound(): Response {
  return Response.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}
/** Constant-time equality via digest comparison; safe for any input length. */
function keysMatch(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function GET(request: Request): Promise<Response> {
  if (process.env.NODE_ENV !== 'development') return notFound();

  const expected = process.env.DEV_MAILBOX_TOKEN ?? '';
  if (expected.trim() === '') return notFound();

  const authorization = request.headers.get('authorization') ?? '';
  const provided = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length).trim() : '';
  if (provided === '' || !keysMatch(provided, expected)) return notFound();

  return Response.json({ emails: devMailbox.list() }, { headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Next.js answers unexported methods with 405 (and OPTIONS with 204) — a
 * method-probe would learn this route exists even where every GET 404s.
 * Every supported-but-unauthorized verb therefore exports a handler returning
 * the SAME generic 404, so no method, status code, or Allow header distinguishes
 * an existing route from a missing one, or a configured token from a missing
 * one. The zero-arg arrow satisfies Next's (request: Request) => Response
 * contract without an unused parameter. Deliberately stateless: these never
 * touch the mailbox.
 */
const methodNotFound = (): Response => notFound();

export const POST: (request: Request) => Response = methodNotFound;
export const PUT: (request: Request) => Response = methodNotFound;
export const PATCH: (request: Request) => Response = methodNotFound;
export const DELETE: (request: Request) => Response = methodNotFound;
export const HEAD: (request: Request) => Response = methodNotFound;
export const OPTIONS: (request: Request) => Response = methodNotFound;
