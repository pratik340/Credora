import type { NextAuthOptions } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { authorizeUser } from './service';
import { defaultAuthCtx } from './context';
import { isSessionStale } from './stale-session';

/**
 * NextAuth is used ONLY for session management and the authorize() hook —
 * registration, email verification, and password reset are application-owned
 * server actions (blueprint rev 3 auth contract).
 */
export const authOptions: NextAuthOptions = {
  session: { strategy: 'jwt' },
  providers: [
    Credentials({
      name: 'Email',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        // Per-account login cap. The per-IP login cap lands with the login UI
        // (P2) — the credentials hook carries no request IP.
        const result = await authorizeUser(
          { email: credentials?.email, password: credentials?.password },
          defaultAuthCtx(),
        );
        return result.ok ? { id: result.userId, email: result.email } : null;
      },
    }),
  ],
  callbacks: {
    async jwt({ token }) {
      // JWT interface is Record<string, unknown> in next-auth v4 — narrow iat.
      const issuedAt = typeof token.iat === 'number' ? token.iat : 0;
      const stale = await isSessionStale(issuedAt, token.email);
      return stale ? { ...token, sessionRevoked: true } : token;
    },
    async session({ session, token }) {
      if (token.sessionRevoked === true) {
        // The session token predates a password reset — treat as signed out.
        return { ...session, user: undefined, expires: '1970-01-01T00:00:00+00:00' };
      }
      if (token.sub) session.user = { ...(session.user ?? {}), id: token.sub };
      return session;
    },
  },
};
