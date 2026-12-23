/**
 * Security response headers for Credora web, shared by next.config.mjs and the
 * header tests (the config file is native ESM, so this is plain ESM too).
 *
 * CSP relaxations — each deviation from `default-src 'self'` is documented:
 *
 * 1. `script-src 'self' 'unsafe-inline'` — Next.js App Router injects inline
 *    <script> tags for hydration data and the Server Component flight payload
 *    on every page. Without a nonce pipeline there is no way to allow these
 *    without 'unsafe-inline'. The app itself ships no custom inline scripts
 *    (verified this session: no <script>, dangerouslySetInnerHTML, or
 *    styled-jsx anywhere in src/), so this relaxation exists for the framework
 *    alone. Tightening to nonce/hash is tracked for the Next.js major-upgrade
 *    PR, where middleware-based nonce propagation lands cleanly.
 * 2. `style-src 'self' 'unsafe-inline'` — Next.js injects small inline
 *    style attributes for the App Router's route-announce and skeleton
 *    machinery. The app's own CSS is bundled (globals.css via the root
 *    layout), no custom inline styles are shipped.
 *
 * Everything else is `default-src 'self'`-strict: no external fonts (system
 * font stack), no external images, no analytics beacons, no connect-src
 * targets beyond self. form-action allows only same-origin (covers the
 * NextAuth sign-in POST), and object-src/base-uri/frame-ancestors are locked
 * down. frame-ancestors 'none' plus X-Frame-Options DENY double-covers
 * clickjacking for older browsers.
 */

/** @returns {Array<{ key: string, value: string }>} the full header set. */
export function securityHeaders() {
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  return [
    { key: 'Content-Security-Policy', value: csp },
    // Conservative, non-preload HSTS. max-age is 90 days: long enough to
    // enforce HTTPS meaningfully, short enough to roll back without stranding
    // users. Deliberately NO 'preload' — preload submission is effectively
    // permanent (browser-compiled lists) and requires committing every
    // subdomain to HTTPS, which this product cannot promise yet — and NO
    // 'includeSubDomains', because nothing but the app origin is under
    // Credora control today. Revisit only with a domain-wide HTTPS posture
    // and a deliberate preload-list submission decision.
    { key: 'Strict-Transport-Security', value: 'max-age=7776000' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Frame-Options', value: 'DENY' },
    // Minimal allowlist: the app uses none of these capabilities.
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  ];
}

/**
 * Next.js `headers()` config: one source matching every route.
 * @returns {Array<{ source: string, headers: Array<{ key: string, value: string }> }>} header sources.
 */
export function nextHeadersConfig() {
  return [
    {
      source: '/:path*',
      headers: securityHeaders(),
    },
  ];
}
