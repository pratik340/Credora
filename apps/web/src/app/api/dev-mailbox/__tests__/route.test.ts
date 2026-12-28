import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } from '../route';
import { devMailbox } from '@/lib/mail/dev-mailbox';

/**
 * Route-handler tests for GET /api/dev-mailbox (P5-audit hardening). The
 * handler reads process.env directly, so NODE_ENV and DEV_MAILBOX_TOKEN are
 * controlled with vi.stubEnv and restored after every test. The mailbox is
 * the shared globalThis singleton; each test resets it so no test depends on
 * another's captures.
 *
 * Security contract under test: every failing gate (non-development mode,
 * missing/empty/whitespace token, wrong token, token via query string) and
 * every unsupported HTTP method return the IDENTICAL generic 404 — same
 * status, same body, same headers — so no probe learns whether the route
 * exists, whether a token is configured, or whether authorization failed.
 */

const TOKEN = 'test-token-0123456789abcdef';

/** Uniform-404 assertion: status, body, and cache header all pinned. */
async function expectUniform404(response: Response): Promise<void> {
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: 'Not found' });
  expect(response.headers.get('Cache-Control')).toBe('no-store');
}

function getRequest(url = 'https://credora.test/api/dev-mailbox', authorization?: string): Request {
  return new Request(url, authorization ? { headers: { authorization } } : {});
}

beforeEach(() => {
  devMailbox.reset();
  vi.unstubAllEnvs();
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('DEV_MAILBOX_TOKEN', TOKEN);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/dev-mailbox — success path', () => {
  it('returns captured messages with the correct bearer token', async () => {
    devMailbox.capture({
      kind: 'verify',
      to: 'pavan@credora.example',
      verificationUrl: 'https://credora.test/verify-email?token=SECRET-TOKEN',
    });

    const response = await GET(getRequest('https://credora.test/api/dev-mailbox', `Bearer ${TOKEN}`));

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = (await response.json()) as { emails: Array<{ kind: string; to: string; link: string }> };
    expect(body.emails).toHaveLength(1);
    expect(body.emails[0]).toMatchObject({
      kind: 'verify',
      to: 'pavan@credora.example',
      link: 'https://credora.test/verify-email?token=SECRET-TOKEN',
    });
  });

  it('returns an empty list (not an error) when the mailbox has no captures', async () => {
    const response = await GET(getRequest('https://credora.test/api/dev-mailbox', `Bearer ${TOKEN}`));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ emails: [] });
  });
});

describe('GET /api/dev-mailbox — fail-closed gates', () => {
  it('returns the uniform 404 outside development, even with a valid token', async () => {
    devMailbox.capture({ kind: 'verify', to: 'pavan@credora.example', verificationUrl: 'https://credora.test/v?token=X' });
    vi.stubEnv('NODE_ENV', 'production');

    const response = await GET(getRequest('https://credora.test/api/dev-mailbox', `Bearer ${TOKEN}`));

    await expectUniform404(response);
  });

  it.each([
    ['token unset', undefined],
    ['token empty string', ''],
    ['token whitespace-only', '   '],
  ])('fails closed with the uniform 404 when the %s', async (_label, tokenValue) => {
    if (tokenValue === undefined) {
      vi.unstubAllEnvs();
      vi.stubEnv('NODE_ENV', 'development');
    } else {
      vi.stubEnv('DEV_MAILBOX_TOKEN', tokenValue);
    }

    const response = await GET(getRequest('https://credora.test/api/dev-mailbox', `Bearer ${TOKEN}`));

    await expectUniform404(response);
  });

  it('fails closed on a wrong token', async () => {
    const response = await GET(getRequest('https://credora.test/api/dev-mailbox', 'Bearer definitely-wrong'));

    await expectUniform404(response);
  });

  it('fails closed on a missing Authorization header', async () => {
    const response = await GET(getRequest());

    await expectUniform404(response);
  });

  it('fails closed on a malformed Authorization header (no Bearer scheme)', async () => {
    const response = await GET(getRequest('https://credora.test/api/dev-mailbox', `Token ${TOKEN}`));

    await expectUniform404(response);
  });

  it('fails closed on a case-mismatched Bearer scheme', async () => {
    const response = await GET(getRequest('https://credora.test/api/dev-mailbox', `bearer ${TOKEN}`));

    await expectUniform404(response);
  });

  it('never reveals the token through the uniform 404 body', async () => {
    const response = await GET(getRequest('https://credora.test/api/dev-mailbox', 'Bearer wrong'));

    const text = JSON.stringify(await response.json());
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('token');
  });
});

describe('GET /api/dev-mailbox — token transport', () => {
  it('rejects token-in-query attempts with the uniform 404 (never reads the URL)', async () => {
    const response = await GET(getRequest(`https://credora.test/api/dev-mailbox?key=${TOKEN}`));

    await expectUniform404(response);
  });
});

describe('unsupported methods — uniform 404, no route-existence leak', () => {
  it.each([
    ['POST', POST],
    ['PUT', PUT],
    ['PATCH', PATCH],
    ['DELETE', DELETE],
    ['HEAD', HEAD],
    ['OPTIONS', OPTIONS],
  ])('%s returns the identical generic 404 (even with the correct token)', async (_method, handler) => {
    // The strongest leak would be a method-gated auth difference: probe with
    // the CORRECT token and still demand the same generic 404.
    const response = await handler(getRequest('https://credora.test/api/dev-mailbox', `Bearer ${TOKEN}`));

    await expectUniform404(response);
  });

  it('all unsupported methods return byte-identical bodies and status codes', async () => {
    const handlers = [POST, PUT, PATCH, DELETE, HEAD, OPTIONS];
    const responses = handlers.map((h) => h(getRequest()));
    const bodies = await Promise.all(responses.map((r) => r.text()));
    const statuses = responses.map((r) => r.status);

    expect(new Set(bodies).size).toBe(1);
    expect(new Set(statuses).size).toBe(1);
    expect(statuses[0]).toBe(404);
  });

  it('unsupported methods never touch the mailbox', async () => {
    devMailbox.capture({ kind: 'verify', to: 'pavan@credora.example', verificationUrl: 'https://credora.test/v?token=X' });

    await POST(getRequest());
    await PUT(getRequest());
    await DELETE(getRequest());

    // Exactly the one captured entry remains — no method-driven mutation.
    expect(devMailbox.list()).toHaveLength(1);
  });
});
