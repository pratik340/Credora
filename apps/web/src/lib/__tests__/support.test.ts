import { afterEach, describe, expect, it } from 'vitest';
import { SUPPORT_CONTACT_ENV, supportContactHref } from '../support';

/**
 * Contract for SUPPORT_CONTACT_URL: only a valid https: or mailto: URL may
 * reach the DOM as an anchor href. Anything else — unsafe schemes, downgraded
 * http:, base-less or malformed input — must return null so SupportContact
 * renders its explicit "not yet configured" state instead.
 */
function withEnv(value: string | undefined): string | null {
  if (value === undefined) delete process.env[SUPPORT_CONTACT_ENV];
  else process.env[SUPPORT_CONTACT_ENV] = value;
  return supportContactHref();
}

afterEach(() => {
  delete process.env[SUPPORT_CONTACT_ENV];
});

describe('supportContactHref — accepted', () => {
  it('accepts a valid https URL', () => {
    expect(withEnv('https://support.credora.example/contact')).toBe(
      'https://support.credora.example/contact',
    );
  });

  it('accepts a valid mailto URL with a recipient', () => {
    expect(withEnv('mailto:privacy@credora.example')).toBe('mailto:privacy@credora.example');
  });
});

describe('supportContactHref — rejected', () => {
  const rejected: [string, string][] = [
    ['script scheme', 'javascript:alert(1)'],
    ['data scheme', 'data:text/html,<script>alert(1)</script>'],
    ['downgraded http', 'http://support.credora.example/contact'],
    ['protocol-relative', '//evil.example.invalid/click'],
    ['relative path', 'support/contact'],
    ['malformed', 'https://exa mple.example'],
  ];

  for (const [name, value] of rejected) {
    it(`rejects ${name}`, () => {
      expect(withEnv(value)).toBeNull();
    });
  }

  it('rejects an empty string', () => {
    expect(withEnv('')).toBeNull();
  });

  it('rejects a whitespace-only value', () => {
    expect(withEnv('   \t\n ')).toBeNull();
  });

  it('rejects an unset variable the same as empty', () => {
    expect(withEnv(undefined)).toBeNull();
  });

  it('rejects an uppercase-scheme spoof attempt', () => {
    // URL lowercases protocols, so JAVASCRIPT: must not slip past the check.
    expect(withEnv('JAVASCRIPT:alert(1)')).toBeNull();
  });

  it('rejects a bare mailto with no recipient', () => {
    expect(withEnv('mailto:')).toBeNull();
  });

  it('rejects a header-only mailto with no recipient', () => {
    expect(withEnv('mailto:?subject=Help')).toBeNull();
  });
});
