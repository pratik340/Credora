import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/options';
import AppNav from '@/components/app/AppNav';

/**
 * Frame for signed-in surfaces. Renders only the session-independent chrome;
 * each page re-derives its own authorization (defense in depth).
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  return (
    <div className="min-h-screen bg-surface-muted text-ink-900">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <header className="border-b border-surface-border bg-surface">
        <AppNav signedIn={Boolean(session)} />
      </header>
      <main
        id="main-content"
        className="mx-auto w-full max-w-6xl px-4 py-6 focus:outline-none sm:px-6"
        tabIndex={-1}
      >
        {children}
      </main>
    </div>
  );
}
