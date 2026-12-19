import { VerifyEmailPanel } from '@/components/auth/VerifyEmailPanel';

/**
 * Email verification entry (task security requirement 1): the token arrives
 * via the App Router SERVER-side searchParams and is passed to the
 * confirmation panel as a prop. No window access inside a state initializer,
 * so the server render and the first client render are identical — no
 * hydration mismatch. The panel shows an explicit button and calls
 * verifyEmailAction only on user interaction, never on render or GET.
 */
export default function VerifyEmailPage({
  searchParams,
}: {
  searchParams?: { [key: string]: string | string[] | undefined };
}) {
  const token = typeof searchParams?.token === 'string' ? searchParams.token : null;
  return <VerifyEmailPanel token={token} />;
}
