import { expect, test, type Page } from '@playwright/test';

/**
 * Mobile navigation overflow regression (Phase 7) — updated for the
 * frontend-refresh navigation.
 *
 * Phase 6 fixed a defect where the authenticated nav forced the page
 * horizontally scrollable on narrow viewports. The frontend redesign
 * replaced the wrapped link row with: inline destinations at lg+ and an
 * accessible disclosure drawer below lg (menu button → panel of links,
 * Escape closes). This spec guards the same invariants against the new
 * structure:
 *
 * - at every supported breakpoint the page must never scroll horizontally
 *   (document.documentElement.scrollWidth <= clientWidth) — including while
 *   the mobile drawer is open;
 * - every navigation destination (now including Home) must be reachable and
 *   visible: inline on desktop/tablet, inside the opened drawer on mobile;
 * - a nav link must still navigate at the narrowest width, with aria-current
 *   moving to the visited page (mouse-driven here — the keyboard journey is
 *   owned by keyboard-smoke.spec.ts);
 * - the Sign out control must remain visible and usable at every width (it
 *   lives in the header beside the nav, outside the drawer);
 * - at desktop width the nav must still fit on ONE row.
 *
 * Authentication: every test starts from the session saved by the `setup`
 * project (e2e/auth.setup.ts) — one real form sign-in for the whole suite.
 * Each test still asserts the authenticated shell renders, so a dead
 * session fails loudly rather than passing trivially.
 */

/** All navigation destinations (AppNav.tsx NAV_LINKS). */
const NAV_LINK_LABELS = [
  'Home',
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

/** Below lg (1024px) the destinations live in the drawer: eight destinations
 * plus the session control cannot fit one row at md — measured 840px at a
 * 768px viewport before this threshold moved up. */
function isMobileWidth(width: number): boolean {
  return width < 1024;
}

/**
 * Enter the authenticated app via the saved session and prove it is live.
 * On mobile widths the drawer is opened so its links are visible; on
 * desktop/tablet the links render inline. Returns the main nav locator.
 */
async function openAuthenticated(page: Page, width: number) {
  await page.goto('/dashboard');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeVisible();

  if (isMobileWidth(width)) {
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
  }
  return nav;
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
    const nav = await openAuthenticated(page, width);

    // The page itself must never scroll horizontally — including while the
    // mobile drawer is open.
    await expectNoHorizontalOverflow(page);

    // Every nav destination must be visible with a usable (nonzero) box.
    for (const label of NAV_LINK_LABELS) {
      const link = nav.getByRole('link', { name: label });
      await expect(link, `${label} link visible at ${width}px`).toBeVisible();
      const box = await link.boundingBox();
      expect(box, `${label} link has a rendered box at ${width}px`).not.toBeNull();
      expect(box!.width, `${label} link width at ${width}px`).toBeGreaterThan(0);
      expect(box!.height, `${label} link height at ${width}px`).toBeGreaterThan(0);
    }

    // The session control (Sign out button) must stay visible and usable too —
    // it sits in the header beside the nav at every width.
    const signOut = page.getByRole('button', { name: 'Sign out' });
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

test('nav link is usable at 375px: opening the drawer, clicking Progress navigates and moves aria-current', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const nav = await openAuthenticated(page, 375);

  await nav.getByRole('link', { name: 'Progress' }).click();
  await page.waitForURL('**/progress');

  // The drawer closes on navigation; reopen it to inspect the active state.
  await page.getByRole('button', { name: 'Menu' }).click();

  const progressLink = nav.getByRole('link', { name: 'Progress' });
  await expect(progressLink).toHaveAttribute('aria-current', 'page');
  // Scope to the drawer panel: the hidden desktop list also carries the
  // current link in the DOM, so the document-wide count is 2 by design.
  await expect(nav.locator('#mobile-nav-panel [aria-current="page"]')).toHaveCount(1);

  // Navigation after the click must still not introduce horizontal scroll.
  await expectNoHorizontalOverflow(page);
});
