'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import SignOutButton from './SignOutButton';

/**
 * Nav destinations. `exact: true` marks links that must match the pathname
 * exactly — without it, Home's href `/` would prefix-match EVERY route and
 * steal aria-current from the real section links.
 */
const NAV_LINKS = [
  { href: '/', label: 'Home', exact: true },
  { href: '/dashboard', label: 'Dashboard', exact: false },
  { href: '/profile', label: 'Profile', exact: false },
  { href: '/profile/accounts', label: 'Accounts & enquiries', exact: false },
  { href: '/simulator', label: 'Simulator', exact: false },
  { href: '/report-check', label: 'Report check', exact: false },
  { href: '/progress', label: 'Progress', exact: false },
  { href: '/settings', label: 'Data & privacy', exact: false },
] as const;

/**
 * The nav href representing the current page, or null when none matches.
 * Longest match wins, so /profile/accounts marks "Accounts & enquiries"
 * rather than its parent "Profile". Exact links never take part in prefix
 * matching, so routes outside the nav (/login, /verify-email) still
 * resolve to null.
 */
export function findActiveNavHref(pathname: string): string | null {
  const exactMatch = NAV_LINKS.find((link) => link.exact && pathname === link.href);
  if (exactMatch) return exactMatch.href;
  const matches = NAV_LINKS.filter(
    (link) => !link.exact && (pathname === link.href || pathname.startsWith(`${link.href}/`)),
  );
  if (matches.length === 0) return null;
  return matches.reduce((longest, link) =>
    link.href.length > longest.href.length ? link : longest,
  ).href;
}

const LINK_CLASSES =
  'block rounded-control px-3 py-1.5 text-sm font-medium text-ink-600 transition-colors hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 aria-[current=page]:bg-brand-50 aria-[current=page]:font-semibold aria-[current=page]:text-brand-700 md:inline-block';

/**
 * Main navigation — client-only so aria-current tracks the live pathname.
 * One <nav> landmark serves both modes: desktop (md+) shows the destinations
 * inline; below md they live in a disclosure drawer behind a menu button
 * (aria-expanded state, Escape closes and refocuses the button, every
 * control keeps a visible focus ring). The session control is rendered once
 * beside the nav, so it is equally reachable on every viewport.
 */
export default function AppNav({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname();
  const activeHref = findActiveNavHref(pathname);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // Close the drawer on Escape and restore focus to the menu button.
  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  // Close the drawer when the route changes (link navigation happened).
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const sessionControl = signedIn ? (
    <SignOutButton />
  ) : (
    <Link
      href="/login"
      className="rounded-control px-3 py-1.5 text-sm font-medium text-brand-500 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
    >
      Sign in
    </Link>
  );

  return (
    <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:max-w-none lg:px-10">
      <Link
        href="/dashboard"
        className="flex items-center gap-2.5 rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        {/* Decorative mark (aria-hidden) + wordmark: the link's accessible
            name stays "Credora" for AT and the role-based tests. */}
        <span
          aria-hidden="true"
          className="flex h-9 w-9 items-center justify-center rounded-card bg-brand-500 text-lg font-extrabold text-white shadow-card"
        >
          C
        </span>
        <span className="text-xl font-extrabold tracking-tight text-brand-500">Credora</span>
      </Link>

      <div className="flex items-center gap-2 lg:flex-1 lg:justify-end lg:gap-8">
        <nav aria-label="Main" className="flex items-center">
          {/* Desktop: destinations inline, centered in the space between the
              brand and the session control so wide viewports distribute the
              links instead of clustering them in the middle. */}
          <ul className="hidden list-none items-center gap-1 lg:flex lg:flex-1 lg:justify-center lg:gap-1.5">
            {NAV_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  aria-current={activeHref === link.href ? 'page' : undefined}
                  className={LINK_CLASSES}
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>

          {/* Mobile/tablet: disclosure drawer behind a menu button. Eight
              destinations plus the session control cannot fit one row at md
              (840px needed at 768px wide) — the drawer holds below lg. */}
          <div className="relative lg:hidden">
            <button
              ref={menuButtonRef}
              type="button"
              aria-expanded={menuOpen}
              aria-controls="mobile-nav-panel"
              onClick={() => setMenuOpen((open) => !open)}
              className="rounded-control border border-surface-border bg-surface px-3 py-2 text-sm font-semibold text-ink-700 shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
            >
              {menuOpen ? 'Close' : 'Menu'}
            </button>
            {menuOpen ? (
              <div
                id="mobile-nav-panel"
                className="absolute right-0 top-full z-50 mt-2 w-64 rounded-card border border-surface-border bg-surface p-2 shadow-panel"
              >
                <ul className="list-none">
                  {NAV_LINKS.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        aria-current={activeHref === link.href ? 'page' : undefined}
                        className={`${LINK_CLASSES} py-2.5 text-base`}
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </nav>
        {sessionControl}
      </div>
    </div>
  );
}
