// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ErrorPage from '@/app/error';
import GlobalError from '@/app/global-error';
import NotFound from '@/app/not-found';

// These surfaces must NEVER leak internals to the user. Every test passes an
// error whose message embeds fake secrets, then asserts none of it renders.
const leakyError = Object.assign(new Error('postgres: PAN 1234-5678-9012 leaked'), {
  digest: 'digest-abc123',
  stack: 'Error: postgres secret stack frame at /app/db.ts:1',
});

const VALID_HTTPS = 'https://support.credora.example';
const VALID_MAILTO = 'mailto:support@credora.example';

function expectNoLeak(container: HTMLElement) {
  const text = container.textContent ?? '';
  expect(text).not.toMatch(/PAN/);
  expect(text).not.toMatch(/postgres/);
  expect(text).not.toMatch(/digest-abc123/);
  expect(text).not.toMatch(/stack frame/);
}

describe('ErrorPage (route-segment error boundary)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    cleanup();
  });

  it('renders the styled error state with a working retry action and leaks nothing', async () => {
    const reset = vi.fn();
    const { container } = render(<ErrorPage error={leakyError} reset={reset} />);

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /something went wrong/i })).toBeTruthy();
    expectNoLeak(container);

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('shows the support link only for a valid https SUPPORT_CONTACT_URL', () => {
    vi.stubEnv('SUPPORT_CONTACT_URL', VALID_HTTPS);
    const { container } = render(<ErrorPage error={leakyError} reset={vi.fn()} />);

    const link = screen.getByRole('link', { name: /contact our support team/i });
    expect(link.getAttribute('href')).toBe(VALID_HTTPS);
    expectNoLeak(container);
  });

  it('shows the support link for a valid mailto destination', () => {
    vi.stubEnv('SUPPORT_CONTACT_URL', VALID_MAILTO);
    render(<ErrorPage error={leakyError} reset={vi.fn()} />);

    expect(screen.getByRole('link', { name: /contact our support team/i }).getAttribute('href')).toBe(VALID_MAILTO);
  });

  it('hides the support link when SUPPORT_CONTACT_URL is unset, invalid, or unsafe', () => {
    for (const value of [undefined, '', 'not a url', 'javascript:alert(1)', 'http://insecure.example', 'mailto:']) {
      vi.stubEnv('SUPPORT_CONTACT_URL', value ?? '');
      cleanup();
      const { container } = render(<ErrorPage error={leakyError} reset={vi.fn()} />);

      expect(screen.queryByRole('link', { name: /contact our support team/i })).toBeNull();
      expectNoLeak(container);
    }
  });
});

describe('GlobalError (root error boundary)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    cleanup();
  });

  it('renders its own html/body, a retry action, and leaks nothing', async () => {
    const reset = vi.fn();
    const { container } = render(<GlobalError error={leakyError} reset={reset} />);

    // Next.js requires global-error to render <html> and <body>. In a jsdom
    // test React 19 merges those document-level tags onto the live document
    // (no nested duplicates), so assert the contract against whichever shape
    // React produced: the hoisted document root or a nested element.
    const htmlEl = container.querySelector('html') ?? document.documentElement;
    const bodyEl = container.querySelector('body') ?? document.body;
    expect(htmlEl.getAttribute('lang')).toBe('en');
    expect(bodyEl).not.toBeNull();
    expect(screen.getByRole('heading', { name: /something went wrong/i })).toBeTruthy();
    expectNoLeak(container);

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('never renders a support destination — a root-layout failure trusts nothing else', () => {
    vi.stubEnv('SUPPORT_CONTACT_URL', VALID_HTTPS);
    render(<GlobalError error={leakyError} reset={vi.fn()} />);

    expect(screen.queryByRole('link', { name: /support/i })).toBeNull();
  });
});

describe('NotFound (branded 404)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    cleanup();
  });

  it('renders the 404 state with home and sign-in links', () => {
    const { container } = render(<NotFound />);

    expect(screen.getByRole('heading', { name: /page not found/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /go to the home page/i }).getAttribute('href')).toBe('/');
    expect(screen.getByRole('link', { name: /sign in/i }).getAttribute('href')).toBe('/login');
    expect(screen.queryByRole('link', { name: /contact our support team/i })).toBeNull();
    expectNoLeak(container);
  });

  it('shows the support link only when SUPPORT_CONTACT_URL is configured and valid', () => {
    vi.stubEnv('SUPPORT_CONTACT_URL', VALID_HTTPS);
    render(<NotFound />);
    expect(screen.getByRole('link', { name: /contact our support team/i }).getAttribute('href')).toBe(VALID_HTTPS);

    cleanup();

    vi.stubEnv('SUPPORT_CONTACT_URL', 'javascript:alert(1)');
    render(<NotFound />);
    expect(screen.queryByRole('link', { name: /contact our support team/i })).toBeNull();
  });
});
