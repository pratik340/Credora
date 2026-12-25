import { expect, test, type Page } from '@playwright/test';

/**
 * Keyboard-only smoke (P5-I): driven with Tab / Space / Enter — no mouse
 * events, no element.click(). It walks the real journey: tab order through
 * the login form, the registration form's tab order with the consent
 * checkbox toggled by Space (asserted WITHOUT submitting — production has
 * no mail provider, so a submitted registration can never complete here),
 * then a keyboard sign-in as the fixture's verified test user
 * (e2e/fixtures/create-verified-user.ts — the "seed + test user" path;
 * raw email tokens are stored only as SHA-256 hashes, so there is no
 * honest way to verify a UI-registered account without a mail provider).
 *
 * On the authenticated shell the skip link must be the FIRST Tab stop,
 * receive Enter, and move focus to the main content; the nav must mark
 * exactly one link aria-current for the current page, and keyboard focus
 * must be visibly styled. These are behavioral assertions: remove the skip
 * link, break the focus handoff, or drop aria-current and this spec fails.
 */

const EMAIL = 'e2e-smoke@credora.test';
const PASSWORD = 'Smoke-Test-1';

interface FocusInfo {
  tag: string;
  id: string;
  text: string;
  ariaCurrent: string | null;
}

/** Where the keyboard landed after the last Tab — no selectors, just focus. */
async function focused(page: Page): Promise<FocusInfo> {
  return page.evaluate(() => {
    const el = document.activeElement;
    return {
      tag: el?.tagName.toLowerCase() ?? 'none',
      id: el?.id ?? '',
      text: (el?.textContent ?? '').trim().slice(0, 60),
      ariaCurrent: el?.getAttribute('aria-current') ?? null,
    };
  });
}

/** Tab once and assert focus landed on the expected control. */
async function tabTo(
  page: Page,
  expected: { id?: string; text?: string; tag?: string },
): Promise<FocusInfo> {
  await page.keyboard.press('Tab');
  const info = await focused(page);
  if (expected.id) expect(info.id, 'focus id after Tab').toBe(expected.id);
  if (expected.tag) expect(info.tag, 'focus tag after Tab').toBe(expected.tag);
  if (expected.text) expect(info.text, 'focus text after Tab').toBe(expected.text);
  return info;
}

/** Type into the currently focused control — keyboard input only. */
async function typeInto(page: Page, text: string): Promise<void> {
  await page.keyboard.type(text);
}

/**
 * Walk focus (Tab only) until the named nav link is under the keyboard.
 * The tab count between page load and the nav is content-dependent (links
 * inside main come first once focus starts at the main content), so the
 * walk is bounded, not counted.
 */
async function focusNavLink(page: Page, label: string): Promise<FocusInfo> {
  for (let tabs = 0; tabs < 40; tabs += 1) {
    const inNav = await page.evaluate(() => Boolean(document.activeElement?.closest('nav')));
    const info = await focused(page);
    if (inNav && info.text === label) return info;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Nav link "${label}" not reached within 40 tabs`);
}


/**
 * Walk focus (Tab only) until the focused control matches the expected
 * label. The count between page load and any target is content-dependent
 * (a skip link, a full nav, and hero CTAs can all precede it), so the walk
 * is bounded, not counted.
 */
async function focusByLabel(page: Page, expected: { text: string; tag?: string }): Promise<FocusInfo> {
  for (let tabs = 0; tabs < 40; tabs += 1) {
    const info = await focused(page);
    if (info.text === expected.text && (!expected.tag || info.tag === expected.tag)) return info;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Control "${expected.text}" not reached within 40 tabs`);
}

test('keyboard-only journey: tab order, sign in, skip link, active nav', async ({ page }) => {
  await test.step('login page: sane tab order through the form', async () => {
    await page.goto('/login');
    // Controls stay disabled until hydration (credential-in-URL guard).
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();

    await tabTo(page, { id: 'email' });
    await typeInto(page, EMAIL);
    await tabTo(page, { id: 'password' });
    await typeInto(page, PASSWORD);
    await tabTo(page, { tag: 'button', text: 'Sign in' });
    await tabTo(page, { tag: 'a', text: 'Forgot your password?' });
    await tabTo(page, { tag: 'a', text: 'Create an account' });
    await page.keyboard.press('Enter');
    await page.waitForURL('**/register');
  });

  await test.step('register page: tab order and consent checkbox toggle (no submit)', async () => {
    await expect(page.getByRole('button', { name: 'Create account' })).toBeEnabled();

    await tabTo(page, { id: 'email' });
    await tabTo(page, { id: 'password' });
    await tabTo(page, { id: 'acceptedTerms' });
    // Space is the standard keyboard activation for a checkbox.
    await page.keyboard.press('Space');
    await expect(page.getByRole('checkbox')).toBeChecked();
    await tabTo(page, { tag: 'a', text: 'Terms of use' });
    await tabTo(page, { tag: 'a', text: 'privacy notice' });
    await tabTo(page, { tag: 'button', text: 'Create account' });
    // Off to sign in via the footer link — registration cannot complete
    // without a mail provider (see the fixture note above).
    await tabTo(page, { tag: 'a', text: 'Sign in' });
    await page.keyboard.press('Enter');
    await page.waitForURL('**/login');
  });

  await test.step('keyboard sign-in lands on the app', async () => {
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    await tabTo(page, { id: 'email' });
    await typeInto(page, EMAIL);
    await tabTo(page, { id: 'password' });
    await typeInto(page, PASSWORD);
    await tabTo(page, { tag: 'button', text: 'Sign in' });
    await page.keyboard.press('Enter');

    await page.waitForURL('**/');
    // The redesigned home page carries a skip link and a full nav before the
    // hero CTA, so walk focus to the CTA rather than counting one Tab.
    await focusByLabel(page, { text: 'Open your dashboard', tag: 'a' });
    await page.keyboard.press('Enter');
    await page.waitForURL('**/dashboard');
  });

  await test.step('skip link is the FIRST Tab stop and hands focus to main content', async () => {
    const skipLink = page.getByRole('link', { name: 'Skip to main content' });

    await page.keyboard.press('Tab');
    await expect(skipLink).toBeFocused();

    // Visible focus, not just DOM focus: the :focus-visible rule must paint.
    const skipStyle = await skipLink.evaluate((el) => {
      const style = getComputedStyle(el);
      return { outlineStyle: style.outlineStyle, top: style.top };
    });
    expect(skipStyle.outlineStyle).toBe('solid');
    expect(skipStyle.top).toBe('0px');

    await page.keyboard.press('Enter');
    const focusId = await page.evaluate(() => document.activeElement?.id ?? '');
    expect(focusId, 'skip link must move focus to main content').toBe('main-content');
  });

  await test.step('nav: exactly one aria-current, keyboard focus visibly styled', async () => {
    const nav = page.getByRole('navigation', { name: 'Main' });

    const dashboard = await focusNavLink(page, 'Dashboard');
    expect(dashboard.ariaCurrent, 'Dashboard link carries aria-current').toBe('page');
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);

    const outline = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement as Element);
      return { style: style.outlineStyle, width: style.outlineWidth };
    });
    expect(outline.style).toBe('solid');
    expect(outline.width).toBe('2px');
  });

  await test.step('keyboard navigation moves aria-current to the visited page', async () => {
    // Walk focus until the Simulator link is under the keyboard, then go.
    const before = await focusNavLink(page, 'Simulator');
    expect(before.ariaCurrent, 'Simulator not marked before visiting').toBeNull();
    await page.keyboard.press('Enter');

    await page.waitForURL('**/simulator');
    const nav = page.getByRole('navigation', { name: 'Main' });
    const simulatorLink = nav.getByRole('link', { name: 'Simulator' });
    await expect(simulatorLink).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  });
});
