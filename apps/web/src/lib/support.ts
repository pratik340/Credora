/**
 * The one support/grievance destination for user-facing copy. No email
 * address or URL is invented in code: when SUPPORT_CONTACT_URL is unset,
 * callers render an explicit "not configured" state instead of a dead link.
 *
 * Server-only: process.env is inlined at build time in server components,
 * and every current caller (legal pages, error states) renders on the server.
 */
export const SUPPORT_CONTACT_ENV = 'SUPPORT_CONTACT_URL';

export function supportContactHref(): string | null {
  const value = process.env[SUPPORT_CONTACT_ENV]?.trim();
  return value ? value : null;
}
