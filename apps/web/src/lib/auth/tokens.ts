import { createHash, randomBytes } from 'node:crypto';

/**
 * Email token mechanics (blueprint rev 3): the raw 256-bit token exists only
 * inside the email link; the database stores nothing but its SHA-256 hash.
 */

/** Email verification links are valid for 24 hours. */
export const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60_000;
/** Password reset links are valid for 1 hour. */
export const PASSWORD_RESET_TTL_MS = 60 * 60_000;

export function generateRawToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}
