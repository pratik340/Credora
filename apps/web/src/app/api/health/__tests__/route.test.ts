import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../route';

// Route handler test in the node environment: the db module is mocked, so no
// database is ever touched. The @ alias resolves via vitest.config.ts.
// vi.mock is hoisted above the declaration, so the mock fn must be hoisted too.
const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock('@/lib/db', () => ({
  prisma: { $queryRaw: queryRaw },
}));

const SECRET_SHAPE = 'pg-password-leak-marker';

describe('GET /api/health', () => {
  beforeEach(() => {
    queryRaw.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns 200 with exactly {status:"ok"} when the probe succeeds', async () => {
    queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('returns 503 with exactly {status:"unavailable"} when the probe rejects', async () => {
    // Realistic failure shape: a driver/adapter error with internals in the
    // message that must never reach the response body.
    queryRaw.mockRejectedValue(new Error(`connect ECONNREFUSED ${SECRET_SHAPE}`));

    const response = await GET();

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
  });

  it('returns 503 when the probe hangs past the timeout', async () => {
    vi.useFakeTimers();
    queryRaw.mockReturnValue(new Promise(() => {})); // never settles

    const responsePromise = GET();
    await vi.advanceTimersByTimeAsync(2_000);
    const response = await responsePromise;

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
  });

  it('clears the timeout timer once the probe settles — success and failure', async () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');

    queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    await GET();
    expect(clearSpy).toHaveBeenCalledTimes(1);
    // The timer is gone: advancing past the deadline must not fire anything.
    await vi.advanceTimersByTimeAsync(2_000);

    clearSpy.mockClear();
    queryRaw.mockRejectedValue(new Error('db down'));
    await GET();
    expect(clearSpy).toHaveBeenCalledTimes(1);
  });

  it('carries exactly one key in the body — success and failure', async () => {
    queryRaw.mockResolvedValue([]);
    const ok = await GET();
    expect(Object.keys(await ok.json())).toEqual(['status']);

    queryRaw.mockRejectedValue(new Error('anything'));
    const unavailable = await GET();
    expect(Object.keys(await unavailable.json())).toEqual(['status']);
  });

  it('sets Cache-Control: no-store on the success response', async () => {
    queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('sets Cache-Control: no-store on the unavailable response', async () => {
    queryRaw.mockRejectedValue(new Error('db down'));

    const response = await GET();

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('sets Cache-Control: no-store on the timed-out response', async () => {
    vi.useFakeTimers();
    queryRaw.mockReturnValue(new Promise(() => {})); // never settles

    const responsePromise = GET();
    await vi.advanceTimersByTimeAsync(2_000);
    const response = await responsePromise;

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('returns 503 when initiating the probe throws synchronously', async () => {
    // A broken Prisma client can throw before any promise exists; the probe
    // contract routes even that into the 503 path, never an unhandled 500.
    queryRaw.mockImplementation(() => {
      throw new Error('client not initialized');
    });

    const response = await GET();

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
  });

  it('never leaks error text, stack, or DB detail into the body', async () => {
    const error = new Error(`connect ECONNREFUSED ${SECRET_SHAPE}`);
    error.stack = `stack with ${SECRET_SHAPE}`;
    queryRaw.mockRejectedValue(error);

    const response = await GET();
    const text = JSON.stringify(await response.json());

    expect(text).not.toContain(SECRET_SHAPE);
    expect(text).not.toContain('ECONNREFUSED');
    expect(text).not.toContain('stack');
  });
});
