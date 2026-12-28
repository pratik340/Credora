import type { OutgoingMail } from './mail-sender';

/**
 * Development-only in-memory mail capture. The console adapter already prints
 * outgoing auth mail to the server console; this adds a retrieval surface so
 * a developer (or an E2E test driver) can read the verification/reset link
 * back without SSH-ing into the server log.
 *
 * Hard gates:
 * - capture() is a no-op unless NODE_ENV is exactly 'development' — the
 *   mailbox must never exist in production, test, or staging runtimes.
 * - Bounded ring buffer (last MAX_ENTRIES) so a busy dev session cannot grow
 *   memory without limit.
 * - Entries live only in this process's memory: nothing is written to disk,
 *   the database, or any log file.
 *
 * Reading the mailbox is the dev-mailbox API route's job
 * (src/app/api/dev-mailbox/route.ts), which requires an explicit bearer
 * token (DEV_MAILBOX_TOKEN) and 404s otherwise — this module performs no
 * authorization itself and must never be imported into a production surface.
 */

export interface DevMailboxEntry {
  /** Monotonic sequence, stable across reads. */
  id: number;
  /** ISO timestamp of the capture. */
  at: string;
  kind: OutgoingMail['kind'];
  to: string;
  /**
   * The token-bearing link exactly as the auth flow built it. null for mail
   * kinds that carry no link.
   */
  link: string | null;
}

const MAX_ENTRIES = 50;

class DevMailbox {
  private entries: DevMailboxEntry[] = [];
  private nextId = 1;

  capture(mail: OutgoingMail): void {
    if (process.env.NODE_ENV !== 'development') return;
    const link =
      mail.kind === 'verify'
        ? mail.verificationUrl
        : mail.kind === 'reset'
          ? mail.resetUrl
          : null;
    const entry: DevMailboxEntry = {
      id: this.nextId++,
      at: new Date().toISOString(),
      kind: mail.kind,
      to: mail.to,
      link,
    };
    this.entries.push(entry);
    if (this.entries.length > MAX_ENTRIES) this.entries.shift();
  }

  /**
   * Newest first. Returns a deep copy — the array AND each entry — so a
   * caller mutating a listed entry cannot corrupt the store (a shallow
   * spread would still share the entry objects).
   */
  list(): DevMailboxEntry[] {
    return this.entries.map((entry) => ({ ...entry })).reverse();
  }

  /**
   * Test hook: empties the store and restarts the id sequence. Never called
   * by production code (the route only reads); exists so tests get a clean
   * mailbox regardless of globalThis persistence across hot reloads.
   */
  reset(): void {
    this.entries = [];
    this.nextId = 1;
  }
}

/** Process-wide singleton. Next.js compiles server actions and route
 * handlers into separate bundles, so a plain module-level `const` would give
 * each bundle its own empty store; anchoring on globalThis keeps one shared
 * store per server process. */
const globalStore = globalThis as unknown as { __devMailbox?: DevMailbox };
export const devMailbox: DevMailbox = (globalStore.__devMailbox ??= new DevMailbox());
