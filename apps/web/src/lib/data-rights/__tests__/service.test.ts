import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataRightsDb, DeletionCounts } from '../data-db';
import { deleteAllMyData } from '../service';
import { hashPassword } from '../../auth/password';

/**
 * Service-level unit tests against an in-memory fake: the destructive
 * transaction only ever runs AFTER successful password re-authentication,
 * a wrong password leaves every row untouched, and an unknown user can
 * never reach the deleter. Transaction semantics themselves are proven
 * against real PostgreSQL in data-db.integration.test.ts.
 */

function fakeDb(overrides: Partial<DataRightsDb> = {}): DataRightsDb & {
  deleteUserTree: ReturnType<typeof vi.fn>;
} {
  const counts: DeletionCounts = {
    payments: 0,
    actionItems: 0,
    accounts: 0,
    actionPlans: 0,
    enquiries: 0,
    snapshots: 0,
    reportChecks: 0,
    profiles: 0,
    tokens: 0,
    consents: 0,
  };
  const deleteUserTree = vi.fn().mockResolvedValue(counts);
  return {
    // A real argon2id hash: verifyPassword must SUCCEED for the happy-path
    // tests to reach the deleter.
    getPasswordHash: vi.fn().mockResolvedValue(storedPasswordHash),
    exportUserData: vi.fn().mockResolvedValue(null),
    deleteUserTree,
    // Overrides come last so a test can replace any method — including the
    // deleter itself.
    ...overrides,
  } as DataRightsDb & { deleteUserTree: typeof deleteUserTree };
}

/** Real hash created once in beforeAll (argon2 verify needs a valid hash). */
let storedPasswordHash: string;

beforeAll(async () => {
  storedPasswordHash = await hashPassword('correct-password-1');
});

describe('deleteAllMyData', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('runs the deletion transaction exactly once after a correct password', async () => {
    const db = fakeDb();
    const result = await deleteAllMyData(db, { userId: 'user_1', password: 'correct-password-1' });

    expect(result.ok).toBe(true);
    expect(db.deleteUserTree).toHaveBeenCalledTimes(1);
    expect(db.deleteUserTree).toHaveBeenCalledWith('user_1', expect.any(Date));
  });

  it('refuses a wrong password and never touches the database deletion', async () => {
    const stored = await hashPassword('correct-password-1');
    const db = fakeDb({ getPasswordHash: vi.fn().mockResolvedValue(stored) });
    const result = await deleteAllMyData(db, { userId: 'user_1', password: 'wrong-password-9' });

    expect(result).toEqual({ ok: false, error: { code: 'INVALID_CREDENTIALS' } });
    expect(db.deleteUserTree).not.toHaveBeenCalled();
  });

  it('refuses an unknown user before any deletion attempt', async () => {
    const db = fakeDb({ getPasswordHash: vi.fn().mockResolvedValue(null) });
    const result = await deleteAllMyData(db, { userId: 'ghost', password: 'whatever-1' });

    expect(result).toEqual({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(db.deleteUserTree).not.toHaveBeenCalled();
  });

  it('propagates a failing transaction instead of swallowing it', async () => {
    const db = fakeDb({
      deleteUserTree: vi.fn().mockRejectedValue(new Error('tx failed')),
    });
    await expect(deleteAllMyData(db, { userId: 'user_1', password: 'correct-password-1' })).rejects.toThrow(
      'tx failed',
    );
  });

  it('logs only non-identifying counts on success (no id, no email)', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const counts: DeletionCounts = {
      payments: 3,
      actionItems: 1,
      accounts: 2,
      actionPlans: 1,
      enquiries: 1,
      snapshots: 2,
      reportChecks: 1,
      profiles: 2,
      tokens: 1,
      consents: 1,
    };
    const db = fakeDb({ deleteUserTree: vi.fn().mockResolvedValue(counts) });
    await deleteAllMyData(db, { userId: 'user_1', password: 'correct-password-1' });

    expect(info).toHaveBeenCalledTimes(1);
    const [event, payload] = info.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(event).toBe('dpdp_data_deletion_completed');
    expect(Object.values(payload).every((value) => typeof value === 'number')).toBe(true);
    expect(JSON.stringify(payload)).not.toContain('user_1');
  });
});
