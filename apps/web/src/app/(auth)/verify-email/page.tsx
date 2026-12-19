'use client';

import { useState } from 'react';
import { VerifyEmailPanel } from '@/components/auth/VerifyEmailPanel';

/**
 * Email verification entry (task security requirement 1): the token is read
 * from the query param ON THE CLIENT and passed to the confirmation panel —
 * the panel shows an explicit button and calls verifyEmailAction only on
 * user interaction, never on render or GET.
 */
export default function VerifyEmailPage() {
  const [token] = useState(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('token');
  });
  return <VerifyEmailPanel token={token} />;
}
