/**
 * The one support/grievance destination for user-facing copy. No email
 * address or URL is invented in code: when SUPPORT_CONTACT_URL is unset,
 * callers render an explicit "not configured" state instead of a dead link.
 *
 * Server-only: process.env is inlined at build time in server components,
 * and every current caller (legal pages, error states) renders on the server.
 */
export const SUPPORT_CONTACT_ENV = 'SUPPORT_CONTACT_URL';

/**
 * Only https: and mailto: destinations are safe to render as an anchor href.
 * A misconfigured value — a typo, a placeholder, or an injected payload — must
 * degrade to the explicit "not configured" state, never to a javascript:/data:
 * href or a silently downgraded http: link.
 */
const ALLOWED_HREF_PROTOCOLS = new Set(['https:', 'mailto:']);

export function supportContactHref(): string | null {
  const value = process.env[SUPPORT_CONTACT_ENV]?.trim();
  if (!value) return null;
  let url: URL;
  try {
    // Throws on relative paths and protocol-relative URLs (no base), and on
    // malformed input — all three are rejected, not repaired.
    url = new URL(value);
  } catch {
    return null;
  }
  if (!ALLOWED_HREF_PROTOCOLS.has(url.protocol)) return null;
  if (url.protocol === 'mailto:' && !url.pathname.trim()) return null;
  return value;
}
