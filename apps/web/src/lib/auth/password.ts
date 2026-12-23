import { hash, verify } from '@node-rs/argon2';
import { logError } from '../logging/logger';

/**
 * Argon2id password hashing. Memory-hard parameters pinned here as versioned
 * config (blueprint rev 3). @node-rs/argon2 defaults are argon2id, 19 MiB,
 * 2 iterations — RFC 9106 second-recommended configuration; explicit so a
 * library default change can never silently alter stored-hash parameters.
 */
const ARGON2_CONFIG = {
  memory: 19_456, // KiB
  iterations: 2,
  parallelism: 1,
} as const;

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_CONFIG);
}

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch (err) {
    // Malformed stored hash is a data error, never a failed login.
    logError('password_verify_malformed_hash', err);
    return false;
  }
}

/**
 * Uniform-time "no such user" verification: run a throwaway argon2 verify so
 * the login path spends comparable time whether or not the account exists
 * (no account enumeration via response timing).
 */
export async function fakeVerifyForTiming(): Promise<void> {
  await verify(
    '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2Fsd$YnJvYWNjdXN0cnlzYWx0c2FsdA',
    'timing-equalizer',
  ).catch(() => undefined);
}
