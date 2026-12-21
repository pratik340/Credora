'use client';

import { signOut } from 'next-auth/react';

/** Sign-out control — client-only because next-auth signOut posts a form. */
export default function SignOutButton() {
  return (
    <button type="button" className="link-button" onClick={() => signOut({ callbackUrl: '/' })}>
      Sign out
    </button>
  );
}
