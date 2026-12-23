import { describe, expect, it } from 'vitest';
import { securityHeaders, nextHeadersConfig } from './headers.mjs';

describe('securityHeaders()', () => {
  const headers = securityHeaders();

  it('exposes the required header set', () => {
    expect(headers.map((h) => h.key)).toEqual([
      'Content-Security-Policy',
      'Strict-Transport-Security',
      'X-Content-Type-Options',
      'Referrer-Policy',
      'X-Frame-Options',
      'Permissions-Policy',
    ]);
  });

  it('ships a self-default CSP with documented relaxations only', () => {
    const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    const directives = Object.fromEntries(
      csp.split('; ').map((d) => [d.slice(0, d.indexOf(' ')), d]),
    );

    expect(directives['default-src']).toBe("default-src 'self'");
    // The only relaxations beyond 'self': Next.js App Router's own inline
    // hydration/flight scripts and route-announce inline styles. Everything
    // else is locked to same-origin (or absent).
    expect(directives['script-src']).toBe("script-src 'self' 'unsafe-inline'");
    expect(directives['style-src']).toBe("style-src 'self' 'unsafe-inline'");
    expect(directives['img-src']).toBe("img-src 'self' data:");
    expect(directives['connect-src']).toBe("connect-src 'self'");
    expect(directives['form-action']).toBe("form-action 'self'");
    expect(directives['object-src']).toBe("object-src 'none'");
    expect(directives['base-uri']).toBe("base-uri 'self'");
    expect(directives['frame-ancestors']).toBe("frame-ancestors 'none'");
  });

  it('forbids external origins anywhere in the CSP', () => {
    const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    expect(csp).not.toMatch(/https?:\/\//);
  });

  it('ships conservative non-preload HSTS', () => {
    // No 'preload': list submission is effectively permanent and requires a
    // domain-wide HTTPS commitment this product has not made. No
    // 'includeSubDomains': only the app origin is under Credora control.
    expect(headers.find((h) => h.key === 'Strict-Transport-Security')?.value).toBe(
      'max-age=7776000',
    );
  });

  it('never implies preload-list readiness', () => {
    const hsts = headers.find((h) => h.key === 'Strict-Transport-Security')?.value ?? '';
    expect(hsts).not.toContain('preload');
    expect(hsts).not.toContain('includeSubDomains');
  });

  it('disables MIME sniffing and cross-origin framing', () => {
    expect(headers.find((h) => h.key === 'X-Content-Type-Options')?.value).toBe('nosniff');
    expect(headers.find((h) => h.key === 'X-Frame-Options')?.value).toBe('DENY');
  });

  it('sends a strict referrer policy', () => {
    expect(headers.find((h) => h.key === 'Referrer-Policy')?.value).toBe(
      'strict-origin-when-cross-origin',
    );
  });

  it('denies browser capability access the app does not use', () => {
    const policy = headers.find((h) => h.key === 'Permissions-Policy')?.value ?? '';
    for (const feature of ['camera', 'microphone', 'geolocation', 'payment', 'usb']) {
      expect(policy).toContain(`${feature}=()`);
    }
  });
});

describe('nextHeadersConfig()', () => {
  it('applies the full header set to every route', () => {
    const [source] = nextHeadersConfig();
    expect(source).toBeDefined();
    expect(source?.source).toBe('/:path*');
    expect(source?.headers).toEqual(securityHeaders());
  });
});
