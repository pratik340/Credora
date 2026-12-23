/**
 * Fail-closed E2E database isolation (code-review blocker fix, PR #28).
 *
 * The Playwright webServer runs `prisma migrate deploy` and then boots the
 * real production build. Without a gate, a LOCAL run silently inherits
 * whatever `DATABASE_URL` is in the environment — including a
 * production-like one — and migrates it; the CI disposable postgres service
 * does not by itself make local execution safe. Validation therefore runs
 * BEFORE any migration or app startup, and it inspects the actual URL
 * (host + database name) instead of trusting a variable name:
 *
 * - The E2E database must be named explicitly via `E2E_DATABASE_URL`.
 *   There is deliberately NO fallback to the general-purpose
 *   `DATABASE_URL`, which may point at a production-like database.
 * - Only disposable local targets are approved: host `localhost` or
 *   `127.0.0.1` with database `credora_e2e` (the CI `e2e-keyboard-smoke`
 *   postgres service in .github/workflows/ci.yml) or `credora_test` (the
 *   documented local disposable database, README "E2E smoke test").
 * - Anything else — missing config, an unparseable URL, a remote host, an
 *   unapproved database name — is rejected with a REDACTED error message:
 *   the URL's userinfo (credentials) never appears in errors or logs.
 */

/** A disposable postgres target the E2E suite is allowed to migrate. */
interface ApprovedDbTarget {
  readonly approvedHosts: readonly string[];
  readonly approvedDatabases: readonly string[];
}

export const APPROVED_E2E_DB_TARGETS: readonly ApprovedDbTarget[] = [
  // CI: the e2e-keyboard-smoke job's disposable postgres service
  // (.github/workflows/ci.yml — POSTGRES_USER: credora, POSTGRES_DB:
  // credora_e2e, published on localhost:5432).
  { approvedHosts: ['localhost', '127.0.0.1'], approvedDatabases: ['credora_e2e'] },
  // Local: the documented disposable database (README, "E2E smoke test").
  { approvedHosts: ['localhost', '127.0.0.1'], approvedDatabases: ['credora_test'] },
];

/** Placeholder shown wherever a connection string would leak credentials. */
export const REDACTED_URL = 'postgresql://[REDACTED]';

/**
 * Rebuild a connection string WITHOUT its userinfo (username/password), so
 * the result is safe to print in an error or log. Unparseable input
 * redacts to a fixed placeholder.
 */
export function redactDatabaseUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return REDACTED_URL;
  }
}

export type E2eDbIsolationError =
  | { kind: 'missing'; message: string }
  | { kind: 'unparseable'; message: string }
  | { kind: 'rejected'; message: string };

export type E2eDbIsolationResult =
  | { ok: true; url: string; host: string; database: string }
  | { ok: false; error: E2eDbIsolationError };

export interface E2eDbEnv {
  readonly [key: string]: string | undefined;
}

/**
 * Validate the designated E2E database connection variable. Returns
 * `ok: false` (never throws) so callers can fail closed in whatever
 * context they run — config load, a CLI gate, the seed fixture.
 */
export function validateE2eDatabaseUrl(env: E2eDbEnv): E2eDbIsolationResult {
  const raw = env.E2E_DATABASE_URL?.trim();
  if (!raw) {
    return {
      ok: false,
      error: {
        kind: 'missing',
        message:
          'E2E_DATABASE_URL is not set. The E2E suite refuses to run migrations or start the app without an explicitly designated disposable database (see README, "E2E smoke test"). ' +
          'The general-purpose DATABASE_URL is intentionally NOT accepted: it may point at a production-like database.',
      },
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      ok: false,
      error: {
        kind: 'unparseable',
        message: `E2E_DATABASE_URL is not a valid URL: ${REDACTED_URL}`,
      },
    };
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    return {
      ok: false,
      error: {
        kind: 'rejected',
        message: `E2E_DATABASE_URL must be a postgresql:// URL, got protocol "${parsed.protocol}" (URL redacted: ${redactDatabaseUrl(raw)}).`,
      },
    };
  }

  // Inspect the ACTUAL target — never trust the variable name alone.
  const host = parsed.hostname;
  const database = parsed.pathname.replace(/^\//, '');
  if (!host || !database) {
    return {
      ok: false,
      error: {
        kind: 'rejected',
        message: `E2E_DATABASE_URL has no host or database name (URL redacted: ${redactDatabaseUrl(raw)}).`,
      },
    };
  }

  const approved = APPROVED_E2E_DB_TARGETS.some(
    (target) => target.approvedHosts.includes(host) && target.approvedDatabases.includes(database),
  );
  if (!approved) {
    return {
      ok: false,
      error: {
        kind: 'rejected',
        message:
          `E2E_DATABASE_URL points at a non-disposable target (host "${host}", database "${database}"). ` +
          'Only disposable local postgres instances are approved: host localhost/127.0.0.1 with database ' +
          '"credora_e2e" (the CI e2e-keyboard-smoke service) or "credora_test" (the documented local disposable database). ' +
          `Refusing to migrate or start the app. URL (credentials redacted): ${redactDatabaseUrl(raw)}`,
      },
    };
  }

  return { ok: true, url: raw, host, database };
}

/**
 * The gate used by playwright.config.ts (at module load, before the
 * webServer can run anything): on failure it throws with a redacted
 * message, aborting Playwright before `prisma migrate deploy` or app
 * startup. Also re-exported for the CLI gate and the seed fixture.
 */
export function requireApprovedE2eDatabase(env: E2eDbEnv): {
  url: string;
  host: string;
  database: string;
} {
  const result = validateE2eDatabaseUrl(env);
  if (!result.ok) {
    throw new Error(`E2E database isolation check FAILED: ${result.error.message}`);
  }
  return { url: result.url, host: result.host, database: result.database };
}
