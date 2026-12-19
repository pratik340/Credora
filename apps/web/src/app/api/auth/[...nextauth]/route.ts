import NextAuth from 'next-auth';
import { authOptions } from '@/lib/auth/options';

// Sessions only — registration/verification/reset are application-owned
// server actions (see src/actions/auth.ts).
const handler = NextAuth(authOptions);

export { handler as GET, handler as POST };
