import { defineConfig } from '@playwright/test';
import path from 'node:path';

/**
 * Keyboard-only smoke config (P5-I).
 *
 * The webServer migrates the DISPOSABLE local PostgreSQL (DATABASE_URL from
 * the environment), seeds the verified test user via the fixture, builds the
 * real production bundle, and serves it with `next start`. Production mode
 * is deliberate: the app's strict CSP (no 'unsafe-eval') forbids webpack
 * dev-mode module evaluation, so hydration never completes under `next dev`
 * — and the smoke must exercise the app exactly as shipped, CSP included.
 */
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
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    // One command so `npm run test:e2e` is self-contained once the database
    // is reachable: migrate → fixture user → build → serve.
    command:
      'npm run prisma:deploy && npx tsx apps/web/e2e/fixtures/create-verified-user.ts && npm run build -w @credora/web && npm run start -w @credora/web -- --port 3100 --hostname 127.0.0.1',
    // defaultAuthCtx builds the mail adapter EAGERLY, and the env resolver
    // throws UNCONFIGURED when production mode has no provider — so sign-in
    // 401s in a bare production environment even though the login path never
    // sends mail. Real deployments carry Resend credentials (runbook); the
    // e2e server mirrors that with a placeholder key that is never used.
    env: {
      MAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 'e2e-placeholder-never-used',
      EMAIL_FROM: 'e2e@credora.test',
    },
    url: 'http://127.0.0.1:3100/login',
    cwd: path.join(__dirname, '..', '..'),
    reuseExistingServer: !process.env.CI,
    timeout: 600_000,
  },
});
