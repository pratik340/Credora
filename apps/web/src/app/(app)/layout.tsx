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
    <div>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <header className="app-header">
        <AppNav signedIn={Boolean(session)} />
      </header>
      <main id="main-content" className="app-main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
