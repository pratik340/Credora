import type { NextAuthOptions } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { authorizeUser } from './service';
import { defaultAuthCtx } from './context';
import { isSessionStale } from './session-version';
import { resolveClientIp } from './client-ip';

/**
 * NextAuth is used ONLY for session management and the authorize() hook —
 * registration, email verification, and password reset are application-owned
 * server actions (blueprint rev 3 auth contract).
 */

/** Shared trusted-client-IP resolver (review fix 2) — contract in client-ip.ts. */
function requestIp(req: unknown): string {
  // next-auth v4 hands the authorize hook a request-like object whose header
  // shape varies by runtime — read it defensively.
  return resolveClientIp(new Headers((req as { headers?: HeadersInit } | undefined)?.headers ?? {}));
}

export const authOptions: NextAuthOptions = {
  session: {
    strategy: 'jwt',
    // Locked decision (P5): 7 days for a financial-data product. The JWT is
    // still invalidated early by sessionVersion checks in the callbacks below
    // (password reset bumps the version and revokes every live token).
    maxAge: 7 * 24 * 60 * 60,
  },
  providers: [
    Credentials({
      name: 'Email',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, req) {
        // Both rate-limit dimensions (review fix 3): per-IP from the request
        // headers and per-account from the submitted email.
        const result = await authorizeUser(
          { email: credentials?.email, password: credentials?.password },
          defaultAuthCtx(),
          requestIp(req),
        );
        return result.ok ? { id: result.userId, email: result.email } : null;
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      // Review fix 4 — version-based invalidation: a JWT session is valid
      // only while the sessionVersion it was issued with matches the user's
      // current one (bumped inside the reset transaction). No timestamp
      // comparison, so there is no same-second edge.
      if (user?.id) {
        // First sign-in (or re-auth): adopt the user's current version.
        const { prisma } = await import('../db');
        const db = new (await import('./auth-db')).PrismaAuthDb(prisma);
        const current = await db.getSessionVersion(user.id);
        return { ...token, sessionVersion: current ?? 0 };
      }
      const stale = await isSessionStale(token.sub, token.sessionVersion);
      return stale ? { ...token, sessionRevoked: true } : token;
    },
    async session({ session, token }) {
      if (token.sessionRevoked === true) {
        // The token's session version no longer matches — treat as signed out.
        return { ...session, user: undefined, expires: '1970-01-01T00:00:00+00:00' };
      }
      if (token.sub) session.user = { ...(session.user ?? {}), id: token.sub };
      return session;
    },
  },
};
