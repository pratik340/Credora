import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { requireApprovedE2eDatabase } from './e2e/lib/db-isolation';

/**
 * Keyboard-only smoke config (P5-I).
 *
 * FAIL-CLOSED DATABASE ISOLATION: the webServer migrates a designated
 * DISPOSABLE PostgreSQL database (E2E_DATABASE_URL) and serves the real
 * production bundle with `next start`. Production mode is deliberate: the
 * app's strict CSP (no 'unsafe-eval') forbids webpack dev-mode module
 * evaluation, so hydration never completes under `next dev` — and the smoke
 * must exercise the app exactly as shipped, CSP included.
 *
 * Before ANY of that runs, requireApprovedE2eDatabase() validates the
 * designated E2E database URL — twice, fail-closed:
 *
 * 1. HERE at config load (module scope): an unapproved or missing
 *    E2E_DATABASE_URL aborts Playwright before the webServer can run
 *    anything — before `prisma migrate deploy`, the fixture, or app
 *    startup. A local run can no longer silently inherit a
 *    production-like DATABASE_URL (the CI disposable postgres service
 *    does not by itself make local execution safe).
 * 2. In the webServer chain itself, the first command is
 *    e2e/lib/gate.ts, which re-validates and exits 1 before
 *    `npm run prisma:deploy` — belt and suspenders for any invocation
 *    path that reaches the webServer command.
 *
 * There is deliberately NO fallback to the general-purpose DATABASE_URL:
 * that variable may point at a production-like database. See
 * e2e/lib/db-isolation.ts for the approved-target list (the CI
 * e2e-keyboard-smoke postgres service, and the documented local
 * disposable database) and README ("E2E smoke test") for local setup.
 */
const approvedE2eDb = requireApprovedE2eDatabase(process.env);

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:3100',
    actionTimeout: 30_000,
    navigationTimeout: 120_000,
    trace: 'retain-on-failure',
  },

  projects: [
    {
      // Signs in once and saves the authenticated session (see auth.setup.ts
      // for why the suite must not sign in per test: the login rate limiter
      // allows 5 attempts per 15 min per IP, and the serial suite previously
      // performed 6 sign-ins — the 6th was deterministically rejected in CI).
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
      use: { browserName: 'chromium' },
    },
    {
      name: 'chromium',
      testIgnore: /auth\.setup\.ts/,
      // Every test starts with the saved authenticated session; the setup
      // project must run first (dependencies below).
      use: {
        browserName: 'chromium',
        storageState: path.join(__dirname, 'e2e', '.auth', 'user.json'),
      },
      dependencies: ['setup'],
    },
  ],

  webServer: {
    // One command so `npm run test:e2e` is self-contained once the database
    // is reachable: validate → migrate → fixture user → build → serve. The
    // gate runs FIRST so an unapproved database aborts before
    // prisma:deploy or app startup.
    command:
      'npx tsx apps/web/e2e/lib/gate.ts && npm run prisma:deploy && npx tsx apps/web/e2e/fixtures/create-verified-user.ts && npm run build -w @credora/web && npm run start -w @credora/web -- --port 3100 --hostname 127.0.0.1',
    // The webServer (migrate + fixture + app) and the test process all use
    // the SAME validated disposable database: E2E_DATABASE_URL is exported
    // as DATABASE_URL here, so prisma migrate deploy, the fixture, and the
    // app's Prisma client all resolve to the approved target. The mail
    // env is unchanged (see below).
    env: {
      DATABASE_URL: approvedE2eDb.url,
      MAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 'e2e-placeholder-never-used',
      EMAIL_FROM: 'e2e@credora.test',
      // CI sets these in job env (validate step above); a bare local shell
      // does not, and the production server refuses to boot without them
      // (strict env validation at instrumentation load). Local e2e
      // placeholders: the secret only signs throwaway e2e sessions, and the
      // URL matches the e2e baseURL below.
      NEXTAUTH_URL: 'http://127.0.0.1:3100',
      NEXTAUTH_SECRET: 'e2e-smoke-only-secret',
    },
    // defaultAuthCtx builds the mail adapter EAGERLY, and the env resolver
    // throws UNCONFIGURED when production mode has no provider — so sign-in
    // 401s in a bare production environment even though the login path never
    // sends mail. Real deployments carry Resend credentials (runbook); the
    // e2e server mirrors that with a placeholder key that is never used.
    // (env above passes DATABASE_URL: the validated disposable target.)
    url: 'http://127.0.0.1:3100/login',
    cwd: path.join(__dirname, '..', '..'),
    // Never reuse a pre-existing server (local or CI): if port 3100 is
    // already occupied, the run must FAIL rather than silently execute
    // against an untracked server whose database/env provenance is unknown.
    reuseExistingServer: false,
    timeout: 600_000,
  },
});
