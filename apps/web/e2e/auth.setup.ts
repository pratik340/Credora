import { expect, test as setup } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Authentication setup project: signs in ONCE through the real login form
 * and saves the resulting session as Playwright storageState, which the
 * mobile-nav project then reuses for every test.
 *
 * Why the suite must not sign in per test: the login rate limiter
 * (apps/web/src/lib/auth/rate-limit.ts) allows 5 login attempts per
 * 15 minutes per IP, and authorizeUser consumes budget on EVERY attempt —
 * including successful ones (apps/web/src/lib/auth/service.ts). The
 * previous one-sign-in-per-test design performed 6 serial sign-ins in one
 * server process, so the sixth was deterministically rejected (401) in CI.
 * One setup sign-in plus the keyboard smoke's own single keyboard sign-in
 * keeps the suite at 2 attempts — inside the cap, with the production
 * limiter and its configuration completely untouched.
 *
 * The fixture user comes from e2e/fixtures/create-verified-user.ts, seeded
 * by the webServer chain before any test runs.
 */

const EMAIL = 'e2e-smoke@credora.test';
const PASSWORD = 'Smoke-Test-1';

/** Saved session consumed by the mobile-nav project via `use.storageState`. */
export const STORAGE_STATE = path.join(__dirname, '.auth', 'user.json');

setup('sign in once and save the authenticated session', async ({ page }) => {
  fs.mkdirSync(path.dirname(STORAGE_STATE), { recursive: true });

  await page.goto('/login');
  // Controls stay disabled until hydration (credential-in-URL guard).
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  await page.locator('#email').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/');

  // Prove the session is real before saving it: the authenticated shell
  // must render. A saved-but-dead state would fail every dependent test
  // here, at the source, instead of as five confusing downstream failures.
  await page.goto('/dashboard');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

  await page.context().storageState({ path: STORAGE_STATE });
});
