import Link from 'next/link';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/options';
import SignOutButton from '@/components/app/SignOutButton';

/**
 * Frame for signed-in surfaces. Renders only the session-independent chrome;
 * each page re-derives its own authorization (defense in depth).
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  return (
    <div>
      <header className="app-header">
        <nav aria-label="Main" className="app-nav">
          <Link href="/dashboard" className="app-brand">
            Credora
          </Link>
          <Link href="/dashboard">Dashboard</Link>
          <Link href="/profile">Profile</Link>
          <Link href="/profile/accounts">Accounts & enquiries</Link>
          <Link href="/simulator">Simulator</Link>
          <Link href="/report-check">Report check</Link>
          <Link href="/progress">Progress</Link>
          <Link href="/settings">Data & privacy</Link>
          {session ? <SignOutButton /> : <Link href="/login">Sign in</Link>}
        </nav>
      </header>
      <main className="app-main">{children}</main>
    </div>
  );
}
