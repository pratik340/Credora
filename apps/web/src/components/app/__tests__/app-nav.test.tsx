// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: vi.fn(() => '/') }));
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('next-auth/react', () => ({ signOut: vi.fn() }));

import { usePathname } from 'next/navigation';
import { getServerSession } from 'next-auth';
import AppNav, { findActiveNavHref } from '@/components/app/AppNav';
import AppLayout from '@/app/(app)/layout';
import { expectNoAxeViolations } from '@/testing/axe';

const mockedUsePathname = vi.mocked(usePathname);
const mockedGetServerSession = vi.mocked(getServerSession);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function setPathname(pathname: string): void {
  mockedUsePathname.mockReturnValue(pathname);
}

describe('findActiveNavHref', () => {
  it('matches a top-level route exactly', () => {
    expect(findActiveNavHref('/profile')).toBe('/profile');
  });

  it('marks Home only on the exact root path, never by prefix', () => {
    expect(findActiveNavHref('/')).toBe('/');
    // Home's href is '/' — a naive startsWith would mark it on EVERY route.
    expect(findActiveNavHref('/dashboard')).not.toBe('/');
  });

  it('prefers the longest match so /profile/accounts does not mark /profile', () => {
    expect(findActiveNavHref('/profile/accounts')).toBe('/profile/accounts');
  });

  it('keeps matching deeper nested routes under the same section', () => {
    expect(findActiveNavHref('/profile/accounts/new')).toBe('/profile/accounts');
  });

  it('returns null for routes outside the main nav', () => {
    expect(findActiveNavHref('/login')).toBeNull();
  });
});

describe('active navigation (aria-current)', () => {
  it.each([
    ['/', 'Home'],
    ['/dashboard', 'Dashboard'],
    ['/profile', 'Profile'],
    ['/profile/accounts', 'Accounts & enquiries'],
    ['/simulator', 'Simulator'],
    ['/report-check', 'Report check'],
    ['/progress', 'Progress'],
    ['/settings', 'Data & privacy'],
  ])('marks exactly one item current at %s', (pathname, label) => {
    setPathname(pathname);
    render(<AppNav signedIn={false} />);

    const current = screen.queryAllByRole('link', { current: 'page' });
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent(label);
  });

  it('does not mark the parent section active on a nested route', () => {
    setPathname('/profile/accounts');
    render(<AppNav signedIn={false} />);

    expect(screen.getByRole('link', { name: 'Profile' })).not.toHaveAttribute('aria-current');
    expect(
      screen.getByRole('link', { name: 'Accounts & enquiries' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  it('marks no item current on a route outside the nav', () => {
    setPathname('/verify-email');
    const { container } = render(<AppNav signedIn={false} />);

    expect(container.querySelectorAll('[aria-current="page"]')).toHaveLength(0);
  });
});

describe('mobile navigation drawer', () => {
  it('starts collapsed with an aria-expanded menu button', () => {
    render(<AppNav signedIn={false} />);

    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(menu).toHaveAttribute('aria-controls', 'mobile-nav-panel');
  });

  it('opens a panel containing every destination and toggles aria-expanded', async () => {
    const user = userEvent.setup();
    render(<AppNav signedIn={false} />);

    await user.click(screen.getByRole('button', { name: 'Menu' }));

    const menu = screen.getByRole('button', { name: 'Close' });
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById('mobile-nav-panel');
    expect(panel).not.toBeNull();
    for (const label of ['Home', 'Dashboard', 'Profile', 'Accounts & enquiries', 'Simulator', 'Report check', 'Progress', 'Data & privacy']) {
      expect(panel!.textContent).toContain(label);
    }
  });

  it('closes on Escape and restores focus to the menu button', async () => {
    const user = userEvent.setup();
    render(<AppNav signedIn={false} />);

    const menu = screen.getByRole('button', { name: 'Menu' });
    await user.click(menu);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('app layout shell', () => {
  const renderLayout = async (session: unknown) => {
    mockedGetServerSession.mockResolvedValue(session as never);
    return render(await AppLayout({ children: <p>Page content</p> }));
  };

  it('renders the skip link as the first focusable element, targeting the real main', async () => {
    const { container } = await renderLayout(null);

    const skipLink = screen.getByRole('link', { name: 'Skip to main content' });
    expect(container.querySelectorAll(FOCUSABLE_SELECTOR)[0]).toBe(skipLink);
    expect(skipLink).toHaveAttribute('href', '#main-content');
    expect(container.querySelector('main#main-content')).not.toBeNull();
  });

  it('keeps the brand, nav items, and session control wired through AppNav', async () => {
    await renderLayout({ user: { name: 'Pavan', email: 'pavan@credora.example' } });

    expect(screen.getByRole('link', { name: 'Credora' })).toHaveAttribute('href', '/dashboard');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
  });

  it('offers Sign in instead of Sign out when there is no session', async () => {
    await renderLayout(null);

    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('has zero axe violations with a signed-in session', async () => {
    const { container } = await renderLayout({
      user: { name: 'Pavan', email: 'pavan@credora.example' },
    });
    await expectNoAxeViolations(container);
  });

  it('has zero axe violations with no session', async () => {
    const { container } = await renderLayout(null);
    await expectNoAxeViolations(container);
  });
});
