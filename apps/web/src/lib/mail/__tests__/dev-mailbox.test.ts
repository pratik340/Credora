import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { devMailbox, type DevMailboxEntry } from '../dev-mailbox';

/**
 * Unit tests for the dev-only in-memory mailbox (P5-audit hardening). The
 * mailbox is a process-wide globalThis singleton, so every test resets it in
 * beforeEach — no test depends on ordering or on another test's captures.
 * NODE_ENV is controlled with vi.stubEnv per test; the singleton itself is
 * shared but always empty at test start.
 */

function mail(kind: 'verify' | 'reset' | 'already-registered', to = 'pavan@credora.example') {
  return kind === 'verify'
    ? { kind: 'verify' as const, to, verificationUrl: 'https://credora.test/verify-email?token=SECRET-TOKEN' }
    : kind === 'reset'
      ? { kind: 'reset' as const, to, resetUrl: 'https://credora.test/reset-password?token=SECRET-TOKEN' }
      : { kind: 'already-registered' as const, to };
}

beforeEach(() => {
  devMailbox.reset();
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('DevMailbox.capture gating', () => {
  it('captures an email in explicit development mode', () => {
    vi.stubEnv('NODE_ENV', 'development');

    devMailbox.capture(mail('verify'));

    const entries = devMailbox.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: 1,
      kind: 'verify',
      to: 'pavan@credora.example',
      link: 'https://credora.test/verify-email?token=SECRET-TOKEN',
    });
    expect(typeof entries[0]!.at).toBe('string');
    expect(Number.isNaN(Date.parse(entries[0]!.at))).toBe(false);
  });

  it.each(['production', 'test', 'staging', ''] as const)(
    'is a strict no-op outside development (NODE_ENV=%s)',
    (nodeEnv) => {
      vi.stubEnv('NODE_ENV', nodeEnv);

      devMailbox.capture(mail('verify'));
      devMailbox.capture(mail('reset'));

      expect(devMailbox.list()).toEqual([]);
    },
  );

  it('does not resurrect captured entries when NODE_ENV later becomes development', () => {
    vi.stubEnv('NODE_ENV', 'production');
    devMailbox.capture(mail('verify'));

    vi.stubEnv('NODE_ENV', 'development');
    devMailbox.capture(mail('reset'));

    // Only the development-mode capture exists: gate checks happen per call.
    expect(devMailbox.list()).toHaveLength(1);
    expect(devMailbox.list()[0]!.kind).toBe('reset');
  });

  it('stores the reset URL on reset mail and null link on already-registered', () => {
    vi.stubEnv('NODE_ENV', 'development');

    devMailbox.capture(mail('reset'));
    devMailbox.capture(mail('already-registered'));

    const entries = devMailbox.list();
    expect(entries[1]!.link).toBe('https://credora.test/reset-password?token=SECRET-TOKEN');
    expect(entries[0]!.link).toBeNull();
  });
});

describe('DevMailbox bounds and isolation', () => {
  it('keeps at most 50 entries and evicts the OLDEST first', () => {
    vi.stubEnv('NODE_ENV', 'development');

    for (let i = 1; i <= 55; i += 1) {
      devMailbox.capture(mail('verify', `user-${i}@credora.example`));
    }

    const entries = devMailbox.list();
    expect(entries).toHaveLength(50);
    // Newest first: 55 at the top, 1..5 evicted, 6..55 retained.
    expect(entries[0]!.to).toBe('user-55@credora.example');
    expect(entries[49]!.to).toBe('user-6@credora.example');
    const toes = entries.map((e) => e.to);
    expect(toes).not.toContain('user-1@credora.example');
    expect(toes).not.toContain('user-5@credora.example');
  });

  it('keeps ids monotonic across eviction so re-reads are stable', () => {
    vi.stubEnv('NODE_ENV', 'development');

    for (let i = 1; i <= 52; i += 1) devMailbox.capture(mail('verify', `u${i}@credora.example`));

    const first = devMailbox.list();
    const second = devMailbox.list();
    expect(first.map((e) => e.id)).toEqual(second.map((e) => e.id));
    expect(new Set(first.map((e) => e.id)).size).toBe(50);
  });

  it('list() returns a copy — mutating it cannot touch the store', () => {
    vi.stubEnv('NODE_ENV', 'development');
    devMailbox.capture(mail('verify'));

    const listed: DevMailboxEntry[] = devMailbox.list();
    (listed[0] as { to: string }).to = 'tampered@credora.example';
    listed.pop();

    const fresh = devMailbox.list();
    expect(fresh).toHaveLength(1);
    expect(fresh[0]!.to).toBe('pavan@credora.example');
  });

  it('reset() empties the store and restarts ids (test isolation contract)', () => {
    vi.stubEnv('NODE_ENV', 'development');
    devMailbox.capture(mail('verify'));
    devMailbox.capture(mail('reset'));

    devMailbox.reset();

    expect(devMailbox.list()).toEqual([]);
    devMailbox.capture(mail('verify'));
    expect(devMailbox.list()[0]!.id).toBe(1);
  });
});
