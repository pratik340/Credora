'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import SignOutButton from './SignOutButton';

const NAV_LINKS = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/profile', label: 'Profile' },
  { href: '/profile/accounts', label: 'Accounts & enquiries' },
  { href: '/simulator', label: 'Simulator' },
  { href: '/report-check', label: 'Report check' },
  { href: '/progress', label: 'Progress' },
  { href: '/settings', label: 'Data & privacy' },
] as const;

/**
 * The nav href representing the current page, or null when none matches.
 * Longest match wins, so /profile/accounts marks "Accounts & enquiries"
 * rather than its parent "Profile".
 */
export function findActiveNavHref(pathname: string): string | null {
  const matches = NAV_LINKS.filter(
    (link) => pathname === link.href || pathname.startsWith(`${link.href}/`),
  );
  if (matches.length === 0) return null;
  return matches.reduce((longest, link) =>
    link.href.length > longest.href.length ? link : longest,
  ).href;
}

/** Main navigation — client-only so aria-current tracks the live pathname. */
export default function AppNav({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname();
  const activeHref = findActiveNavHref(pathname);

  return (
    <nav aria-label="Main" className="app-nav">
      <Link href="/dashboard" className="app-brand">
        Credora
      </Link>
      {NAV_LINKS.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          aria-current={activeHref === link.href ? 'page' : undefined}
        >
          {link.label}
        </Link>
      ))}
      {signedIn ? <SignOutButton /> : <Link href="/login">Sign in</Link>}
    </nav>
  );
}
