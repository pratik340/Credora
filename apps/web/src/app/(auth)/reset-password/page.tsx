import { ResetPasswordPanel, ResetPasswordMissingToken } from '@/components/auth/ResetPasswordPanel';

/**
 * Password reset entry (task security requirement 1): the token arrives via
 * the App Router SERVER-side searchParams and is passed to the panel as a
 * prop — no window access inside a state initializer, so there is no
 * hydration mismatch. The token is consumed ONLY when the user submits the
 * reset form via resetPasswordAction — never on render or GET.
 */
export default function ResetPasswordPage({
  searchParams,
}: {
  searchParams?: { [key: string]: string | string[] | undefined };
}) {
  const token = typeof searchParams?.token === 'string' ? searchParams.token : null;
  if (token === null) return <ResetPasswordMissingToken />;
  return <ResetPasswordPanel token={token} />;
}
