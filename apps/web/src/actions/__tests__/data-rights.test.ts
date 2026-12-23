import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteMyDataAction } from '@/actions/data-rights';

/**
 * Action boundary tests: authentication is required before any data-rights
 * operation, malformed input never reaches the service, and service errors
 * map to safe generic messages that never confirm account state to an
 * unauthenticated caller. The service and stores are mocked — their own
 * suites (including real-PostgreSQL) prove their behavior.
 */

const serviceMocks = vi.hoisted(() => ({
  deleteAllMyData: vi.fn(),
}));

const sessionMocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: sessionMocks.getServerSession }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/data-rights/data-db', () => ({ PrismaDataRightsDb: class {} }));
vi.mock('@/lib/data-rights/service', () => serviceMocks);

function mustType<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a call');
  return value;
}

beforeEach(() => {
  sessionMocks.getServerSession.mockReset();
  serviceMocks.deleteAllMyData.mockReset();
});

describe('deleteMyDataAction', () => {
  it('refuses a signed-out caller and never touches the service', async () => {
    sessionMocks.getServerSession.mockResolvedValue(null);

    const result = await deleteMyDataAction({ password: 'whatever-1' });

    expect(result).toEqual({ ok: false, error: 'Please sign in first.' });
    expect(serviceMocks.deleteAllMyData).not.toHaveBeenCalled();
  });

  it('refuses malformed input before touching the service', async () => {
    sessionMocks.getServerSession.mockResolvedValue({ user: { id: 'user_1' } });

    const result = await deleteMyDataAction({ password: '' });

    expect(result).toEqual({ ok: false, error: 'Enter your password to confirm.' });
    expect(serviceMocks.deleteAllMyData).not.toHaveBeenCalled();
  });

  it('delegates to the service with the SESSION-derived user id', async () => {
    sessionMocks.getServerSession.mockResolvedValue({ user: { id: 'user_from_session' } });
    serviceMocks.deleteAllMyData.mockResolvedValue({ ok: true, counts: {} });

    const result = await deleteMyDataAction({ password: 'whatever-1' });

    expect(result.ok).toBe(true);
    expect(serviceMocks.deleteAllMyData).toHaveBeenCalledTimes(1);
    const firstCall = serviceMocks.deleteAllMyData.mock.calls[0];
    expect(firstCall).toBeDefined();
    const [db, input] = mustType(firstCall);
    expect(db).toBeInstanceOf(Object);
    expect(input).toEqual({ userId: 'user_from_session', password: 'whatever-1' });
  });

  it('maps a wrong password to a message that confirms nothing was deleted', async () => {
    sessionMocks.getServerSession.mockResolvedValue({ user: { id: 'user_1' } });
    serviceMocks.deleteAllMyData.mockResolvedValue({
      ok: false,
      error: { code: 'INVALID_CREDENTIALS' },
    });

    const result = await deleteMyDataAction({ password: 'wrong-pass-9' });

    expect(result).toEqual({
      ok: false,
      error: 'Incorrect password. Nothing was deleted — your account and data are unchanged.',
    });
  });

  it('maps unknown service errors to a generic safe message', async () => {
    sessionMocks.getServerSession.mockResolvedValue({ user: { id: 'user_1' } });
    serviceMocks.deleteAllMyData.mockResolvedValue({ ok: false, error: { code: 'NOT_FOUND' } });

    const result = await deleteMyDataAction({ password: 'whatever-1' });

    expect(result).toEqual({
      ok: false,
      error: 'Something went wrong. Nothing was deleted — please try again.',
    });
  });
});
