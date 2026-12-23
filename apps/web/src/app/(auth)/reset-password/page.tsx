import { ResetPasswordPanel, ResetPasswordMissingToken } from '@/components/auth/ResetPasswordPanel';

/**
 * Password reset entry (task security requirement 1): the token arrives via
 * the App Router SERVER-side searchParams and is passed to the panel as a
 * prop — no window access inside a state initializer, so there is no
 * hydration mismatch. The token is consumed ONLY when the user submits the
 * reset form via resetPasswordAction — never on render or GET.
 */
export default async function ResetPasswordPage({
  searchParams,
}: {
  // Next 16: searchParams is a Promise on the server.
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const resolved = await searchParams;
  const token = typeof resolved?.token === 'string' ? resolved.token : null;
  if (token === null) return <ResetPasswordMissingToken />;
  return <ResetPasswordPanel token={token} />;
}
