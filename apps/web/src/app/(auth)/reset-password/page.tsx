'use client';

import { useState } from 'react';
import { ResetPasswordPanel, ResetPasswordMissingToken } from '@/components/auth/ResetPasswordPanel';

/**
 * Password reset entry (task security requirement 1): the token is read from
 * the query param ON THE CLIENT and consumed ONLY when the user submits the
 * reset form via resetPasswordAction — never on render or GET.
 */
export default function ResetPasswordPage() {
  const [token] = useState(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('token');
  });
  if (token === null) return <ResetPasswordMissingToken />;
  return <ResetPasswordPanel token={token} />;
}
