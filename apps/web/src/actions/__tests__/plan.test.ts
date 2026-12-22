import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dismissPlanAction,
  generatePlanAction,
  transitionItemAction,
} from '@/actions/plan';
import type { ProfileRow } from '@/lib/profile/types';

/**
 * Action boundary tests: authentication is required for every operation,
 * Zod rejects malformed input before any store is touched, service error
 * codes map to safe generic messages, and no money ever crosses the
 * boundary in any form. The service and stores are mocked — their own
 * suites (including real-PostgreSQL) prove their behavior.
 */

const serviceMocks = vi.hoisted(() => ({
  generatePlan: vi.fn(),
  transitionItem: vi.fn(),
  dismissPlan: vi.fn(),
}));

const storeMocks = vi.hoisted(() => ({
  findCurrentProfile: vi.fn(),
}));

const sessionMocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: sessionMocks.getServerSession }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/profile/profile-db', () => ({
  PrismaProfileStore: class {
    findCurrentProfile = storeMocks.findCurrentProfile;
  },
}));
vi.mock('@/lib/plan/plan-db', () => ({ PrismaPlanStore: class {} }));
vi.mock('@/lib/plan/service', () => serviceMocks);

function profileFixture(overrides: Partial<ProfileRow> = {}): ProfileRow {
  return {
    id: 'profile_1',
    userId: 'user_1',
    source: 'USER_ENTERED',
    isCurrent: true,
    score: 720,
    scoreBand: 'GOOD',
    isThinFile: false,
    monthlyIncomePaise: null,
    createdAt: new Date('2026-12-01'),
    accounts: [],
    enquiries: [],
    ...overrides,
  };
}

beforeEach(() => {
  sessionMocks.getServerSession.mockReset();
  storeMocks.findCurrentProfile.mockReset();
  serviceMocks.generatePlan.mockReset();
  serviceMocks.transitionItem.mockReset();
  serviceMocks.dismissPlan.mockReset();
});

describe('authentication boundary', () => {
  it('refuses every operation for a signed-out caller and never touches the service', async () => {
    sessionMocks.getServerSession.mockResolvedValue(null);

    const [generated, transitioned, dismissed] = await Promise.all([
      generatePlanAction(),
      transitionItemAction({ itemId: 'item_1', resolution: 'DONE' }),
      dismissPlanAction({ planId: 'plan_1' }),
    ]);

    expect(generated).toEqual({ ok: false, error: 'Please sign in first.' });
    expect(transitioned).toEqual({ ok: false, error: 'Please sign in first.' });
    expect(dismissed).toEqual({ ok: false, error: 'Please sign in first.' });
    expect(serviceMocks.generatePlan).not.toHaveBeenCalled();
    expect(serviceMocks.transitionItem).not.toHaveBeenCalled();
    expect(serviceMocks.dismissPlan).not.toHaveBeenCalled();
  });
});

describe('generatePlanAction', () => {
  it('runs the service on the CURRENT profile with a server-clock asOf and reports forked generation on a DEMO profile', async () => {
    sessionMocks.getServerSession.mockResolvedValue({ user: { id: 'user_1' } });
    const demo = profileFixture({ source: 'DEMO' });
    storeMocks.findCurrentProfile.mockResolvedValue(demo);
    serviceMocks.generatePlan.mockResolvedValue({
      ok: true,
      value: { planId: 'plan_1', profileId: 'fork_1', forked: true, itemCount: 2 },
    });

    const result = await generatePlanAction();

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message).toMatch(/own copy/i);
    expect(serviceMocks.generatePlan).toHaveBeenCalledTimes(1);
    const [store, userId, profile, asOf] = serviceMocks.generatePlan.mock.calls[0]!;
    expect(userId).toBe('user_1');
    expect(profile).toBe(demo);
    expect(asOf).toBeInstanceOf(Date); // server clock — never a client timestamp
    expect(store).toBeDefined();
  });

  it('maps a missing profile to a safe NOT_FOUND message without calling the service', async () => {
    sessionMocks.getServerSession.mockResolvedValue({ user: { id: 'user_1' } });
    storeMocks.findCurrentProfile.mockResolvedValue(null);

    const result = await generatePlanAction();

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/add a profile first/i);
    expect(serviceMocks.generatePlan).not.toHaveBeenCalled();
  });

  it('reports a healthy profile (zero items) without promising anything', async () => {
    sessionMocks.getServerSession.mockResolvedValue({ user: { id: 'user_1' } });
    storeMocks.findCurrentProfile.mockResolvedValue(profileFixture());
    serviceMocks.generatePlan.mockResolvedValue({
      ok: true,
      value: { planId: null, profileId: 'profile_1', forked: false, itemCount: 0 },
    });

    const result = await generatePlanAction();

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message).toMatch(/healthy/i);
  });
});

describe('transitionItemAction', () => {
  const userId = 'user_1';

  beforeEach(() => {
    sessionMocks.getServerSession.mockResolvedValue({ user: { id: userId } });
  });

  it('rejects malformed input at the Zod boundary before any store or service call', async () => {
    for (const bad of [
      { itemId: '', resolution: 'DONE' as const },
      { itemId: 'item_1', resolution: 'UNDO' as never },
      // A smuggled money field must not slip through the trust boundary.
      { itemId: 'item_1', resolution: 'DONE' as const, payDownPaise: '999' } as object,
    ]) {
      const result = await transitionItemAction(bad as never);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/check the form/i);
    }
    expect(serviceMocks.transitionItem).not.toHaveBeenCalled();
  });

  it('maps service ownership failures to a safe message (no cross-user data leaks)', async () => {
    serviceMocks.transitionItem.mockResolvedValue({ ok: false, code: 'FORBIDDEN' });

    const result = await transitionItemAction({ itemId: 'item_other_users', resolution: 'DONE' });

    expect(result).toEqual({ ok: false, error: 'That record does not belong to your account.' });
    // Ownership itself is re-derived inside the service from the session userId.
    expect(serviceMocks.transitionItem.mock.calls[0]![1]).toBe(userId);
  });

  it('maps lifecycle guards to their safe messages', async () => {
    serviceMocks.transitionItem.mockResolvedValue({ ok: false, code: 'ITEM_NOT_PENDING' });
    expect(await transitionItemAction({ itemId: 'item_1', resolution: 'DONE' })).toEqual({
      ok: false,
      error: 'That step was already handled.',
    });

    serviceMocks.transitionItem.mockResolvedValue({ ok: false, code: 'PLAN_NOT_ACTIVE' });
    expect(await transitionItemAction({ itemId: 'item_1', resolution: 'SKIPPED' })).toEqual({
      ok: false,
      error: 'That plan is no longer active — generate a fresh one.',
    });
  });

  it('reports a successful DONE with the fork wording on a DEMO profile', async () => {
    serviceMocks.transitionItem.mockResolvedValue({
      ok: true,
      value: { forked: true, profileId: 'fork_1', planId: 'plan_1', itemId: 'item_1', status: 'DONE', planStatus: 'IN_PROGRESS', resolvedAt: new Date(), resolvedPaymentCount: 1 },
    });

    const result = await transitionItemAction({ itemId: 'item_1', resolution: 'DONE' });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message).toMatch(/own copy/i);
  });
});

describe('dismissPlanAction', () => {
  it('rejects a malformed plan id and maps an idempotent no-op honestly', async () => {
    sessionMocks.getServerSession.mockResolvedValue({ user: { id: 'user_1' } });

    const invalid = await dismissPlanAction({ planId: '' });
    expect(invalid.ok).toBe(false);
    expect(serviceMocks.dismissPlan).not.toHaveBeenCalled();

    serviceMocks.dismissPlan.mockResolvedValue({ ok: true, value: { forked: false, profileId: 'profile_1', applied: false } });
    const result = await dismissPlanAction({ planId: 'plan_1' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message).toMatch(/already resolved or dismissed/i);
  });
});

describe('money across the boundary', () => {
  it('never returns numeric money from any plan action — messages and status only', async () => {
    sessionMocks.getServerSession.mockResolvedValue({ user: { id: 'user_1' } });
    storeMocks.findCurrentProfile.mockResolvedValue(profileFixture());
    serviceMocks.generatePlan.mockResolvedValue({
      ok: true,
      value: { planId: 'plan_1', profileId: 'profile_1', forked: false, itemCount: 1 },
    });

    const result = await generatePlanAction();
    const serialized = JSON.parse(JSON.stringify(result));
    const walk = (value: unknown): boolean =>
      typeof value === 'number' || typeof value === 'bigint'
        ? false
        : value === null || typeof value !== 'object'
          ? true
          : Object.values(value).every(walk);
    expect(walk(serialized)).toBe(true); // only strings/booleans cross
  });
});
