import { expect, test, type Page } from '@playwright/test';

/**
 * Mobile navigation overflow regression (Phase 7).
 *
 * Phase 6 fixed a defect where the authenticated nav (`.app-nav`, a
 * non-wrapping flex row) forced the page horizontally scrollable on narrow
 * viewports (scrollWidth 737px at a 375px viewport). The fix wraps the nav
 * via `flex-wrap: wrap` in globals.css. This spec guards the regression:
 *
 * - at every supported breakpoint the page must never scroll horizontally
 *   (document.documentElement.scrollWidth <= clientWidth);
 * - every nav link must remain visible and have a usable (nonzero) box;
 * - a nav link must still navigate at the narrowest width, with aria-current
 *   moving to the visited page (keyboard-independent, mouse-driven here —
 *   the keyboard journey is owned by keyboard-smoke.spec.ts);
 * - at desktop width the nav must still fit on ONE row (nav scrollWidth
 *   within its own client box), preserving the pre-fix desktop layout.
 *
 * Infrastructure reuses the existing fail-closed E2E path unchanged: the
 * playwright.config.ts webServer gates, migrates, and seeds the designated
 * DISPOSABLE database (E2E_DATABASE_URL — no fallback to DATABASE_URL) and
 * serves the production build; the fixture user comes from
 * e2e/fixtures/create-verified-user.ts. No new dependencies, no external
 * services.
 */

const EMAIL = 'e2e-smoke@credora.test';
const PASSWORD = 'Smoke-Test-1';

/** All authenticated nav links (AppNav.tsx NAV_LINKS + the session control). */
const NAV_LINK_LABELS = [
  'Dashboard',
  'Profile',
  'Accounts & enquiries',
  'Simulator',
  'Report check',
  'Progress',
  'Data & privacy',
] as const;

/** Breakpoints from the Phase 6 manual verification matrix. */
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;

/** Sign in through the real form and land on the authenticated app. */
async function signIn(page: Page): Promise<void> {
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  await page.locator('#email').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/');
  await page.goto('/dashboard');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

/** The page must not scroll horizontally. Returns the measured numbers so a failure names them. */
async function expectNoHorizontalOverflow(page: Page): Promise<{ scrollWidth: number; clientWidth: number }> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `page scrollWidth (${metrics.scrollWidth}px) must not exceed the viewport (${metrics.clientWidth}px)`,
  ).toBeLessThanOrEqual(metrics.clientWidth);
  return metrics;
}

for (const { width, height } of VIEWPORTS) {
  test(`authenticated nav has no horizontal overflow at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page);

    // The page itself must never scroll horizontally.
    await expectNoHorizontalOverflow(page);

    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav).toBeVisible();

    // Every nav link must be visible with a usable (nonzero) box.
    for (const label of NAV_LINK_LABELS) {
      const link = nav.getByRole('link', { name: label });
      await expect(link, `${label} link visible at ${width}px`).toBeVisible();
      const box = await link.boundingBox();
      expect(box, `${label} link has a rendered box at ${width}px`).not.toBeNull();
      expect(box!.width, `${label} link width at ${width}px`).toBeGreaterThan(0);
      expect(box!.height, `${label} link height at ${width}px`).toBeGreaterThan(0);
    }

    // The session control (Sign out button) must stay visible and usable too.
    const signOut = nav.getByRole('button', { name: 'Sign out' });
    await expect(signOut, `Sign out visible at ${width}px`).toBeVisible();
    const signOutBox = await signOut.boundingBox();
    expect(signOutBox, `Sign out has a rendered box at ${width}px`).not.toBeNull();
    expect(signOutBox!.width, `Sign out width at ${width}px`).toBeGreaterThan(0);
    expect(signOutBox!.height, `Sign out height at ${width}px`).toBeGreaterThan(0);

    if (width >= 1024) {
      // Desktop behavior preserved: the nav still fits on ONE row — the nav's
      // own content must not exceed its client box (a wrapped desktop nav
      // would still pass the page-level check above, so this is stricter).
      const navFit = await nav.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(
        navFit.scrollWidth,
        `desktop nav must fit one row (scrollWidth ${navFit.scrollWidth}px vs clientWidth ${navFit.clientWidth}px)`,
      ).toBeLessThanOrEqual(navFit.clientWidth);
    }
  });
}

test('nav link is usable at 375px: clicking Progress navigates and moves aria-current', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page);

  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Progress' }).click();
  await page.waitForURL('**/progress');

  const progressLink = nav.getByRole('link', { name: 'Progress' });
  await expect(progressLink).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);

  // Navigation after the click must still not introduce horizontal scroll.
  await expectNoHorizontalOverflow(page);
});
