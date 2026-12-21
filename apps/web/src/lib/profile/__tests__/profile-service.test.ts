import { beforeEach, describe, expect, it } from 'vitest';
import {
  addAccountToProfile,
  addEnquiryToProfile,
  addPaymentToAccount,
  createUserProfile,
  saveProfileBasics,
} from '../service';
import { InMemoryProfileStore } from './fake-store';
import type { ProfileRow } from '../types';

/** Service-layer tests: authorization re-derivation and the demo-edit fork. */

const store = new InMemoryProfileStore();
const userA = 'user_a';
const userB = 'user_b';

const basics = { score: 720, isThinFile: false, monthlyIncomePaise: 4_500_000n };
const changedBasics = { score: 680, isThinFile: true, monthlyIncomePaise: 6_000_000n };

async function seedDemoProfileFor(userId: string): Promise<ProfileRow> {
  const store2 = store as InMemoryProfileStore;
  store2.profiles.set('demo_profile', {
    id: 'demo_profile',
    userId,
    source: 'DEMO',
    isCurrent: true,
    score: null,
    scoreBand: null,
    isThinFile: false,
    monthlyIncomePaise: null,
    createdAt: new Date(),
    accounts: [
      {
        id: 'demo_card',
        profileId: 'demo_profile',
        type: 'CREDIT_CARD',
        lender: 'Sample Bank',
        creditLimitPaise: 1_000_0000n,
        currentBalancePaise: 4_200_000n,
        openedOn: new Date('2024-01-15'),
        tenureMonths: null,
        monthlyEmiPaise: null,
        status: 'ACTIVE',
        statusChangedOn: null,
        payments: [
          {
            id: 'demo_payment',
            accountId: 'demo_card',
            dueOn: new Date('2026-06-05'),
            status: 'LATE_30',
            daysLate: 12,
            amountPaise: 500_000n,
            reportedOn: null,
          },
        ],
      },
    ],
    enquiries: [
      {
        id: 'demo_enquiry',
        profileId: 'demo_profile',
        requestedOn: new Date('2026-07-01'),
        purpose: 'CREDIT_CARD',
        lender: 'Sample NBFC',
      },
    ],
  });
  return store2.profiles.get('demo_profile') as ProfileRow;
}

beforeEach(() => {
  store.profiles.clear();
});

describe('saveProfileBasics on a DEMO profile (the locked fork)', () => {
  beforeEach(async () => {
    await seedDemoProfileFor(userA);
  });

  it('creates a separate USER_ENTERED copy carrying the edits', async () => {
    const result = await saveProfileBasics(store, userA, 'demo_profile', changedBasics);
    expect(result).toEqual({ ok: true, value: { forked: true } });

    const current = await store.findCurrentProfile(userA);
    expect(current?.source).toBe('USER_ENTERED');
    expect(current?.id).not.toBe('demo_profile');
    expect(current?.score).toBe(680);
    expect(current?.isThinFile).toBe(true);
  });

  it('copies the accounts, payments, and enquiries; preserves the DEMO original content', async () => {
    await saveProfileBasics(store, userA, 'demo_profile', changedBasics);

    const original = await store.findProfile('demo_profile');
    expect(original?.source).toBe('DEMO');
    expect(original?.score).toBeNull();
    expect(original?.accounts).toHaveLength(1);
    expect(original?.accounts[0]?.id).toBe('demo_card');
    expect(original?.accounts[0]?.payments).toHaveLength(1);
    expect(original?.enquiries).toHaveLength(1);

    const fork = await store.findCurrentProfile(userA);
    expect(fork?.accounts).toHaveLength(1);
    expect(fork?.accounts[0]?.payments).toHaveLength(1);
    expect(fork?.accounts[0]?.currentBalancePaise).toBe(4_200_000n);
    expect(fork?.enquiries).toHaveLength(1);
  });

  it('leaves exactly one live profile — the fork', async () => {
    await saveProfileBasics(store, userA, 'demo_profile', changedBasics);
    expect((await store.findProfile('demo_profile'))?.isCurrent).toBe(false);
    expect((await store.findCurrentProfile(userA))?.source).toBe('USER_ENTERED');
  });
});

describe('saveProfileBasics on a USER_ENTERED profile', () => {
  it('updates in place without forking', async () => {
    const created = await createUserProfile(store, userA, basics);
    if (!created.ok) throw new Error('unexpected setup failure');
    const result = await saveProfileBasics(store, userA, created.value.profileId, changedBasics);
    expect(result).toEqual({ ok: true, value: { forked: false } });
    expect(store.profiles.size).toBe(1);
    expect((await store.findProfile(created.value.profileId))?.score).toBe(680);
  });
});

describe('authorization re-derivation', () => {
  beforeEach(async () => {
    await seedDemoProfileFor(userA);
    await createUserProfile(store, userB, basics);
  });

  it('refuses user B saving user A profile by ID manipulation', async () => {
    const result = await saveProfileBasics(store, userB, 'demo_profile', changedBasics);
    expect(result).toEqual({ ok: false, code: 'FORBIDDEN' });
    // Nothing was forked or mutated.
    expect((await store.findProfile('demo_profile'))?.isCurrent).toBe(true);
    expect((await store.findCurrentProfile(userB))?.id).not.toBe('demo_profile');
  });

  it('refuses unknown profile IDs', async () => {
    expect(await saveProfileBasics(store, userA, 'nope', changedBasics)).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
  });

  it('refuses user B adding a payment to user A account', async () => {
    const result = await addPaymentToAccount(store, userB, 'demo_card', {
      dueOn: new Date('2026-08-05'),
      status: 'ON_TIME',
      daysLate: 0,
      amountPaise: null,
    });
    expect(result).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect((await store.findProfile('demo_profile'))?.accounts[0]?.payments).toHaveLength(1);
  });

  it('refuses unknown account IDs on payment entry', async () => {
    expect(
      await addPaymentToAccount(store, userA, 'nope', {
        dueOn: new Date('2026-08-05'),
        status: 'ON_TIME',
        daysLate: 0,
        amountPaise: null,
      }),
    ).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('scopes account and enquiry entry to the caller current profile', async () => {
    const accountResult = await addAccountToProfile(store, userA, {
      type: 'CREDIT_CARD',
      lender: 'User A Bank',
      creditLimitPaise: 5_000_000n,
      currentBalancePaise: 1_000_000n,
      openedOn: new Date('2024-03-01'),
      tenureMonths: null,
      monthlyEmiPaise: null,
      status: 'ACTIVE',
    });
    expect(accountResult).toEqual({ ok: true, value: { profileId: 'demo_profile' } });

    const enquiryResult = await addEnquiryToProfile(store, userA, {
      requestedOn: new Date('2026-08-01'),
      purpose: 'PERSONAL_LOAN',
      lender: null,
    });
    expect(enquiryResult.ok).toBe(true);
    // user B current profile untouched.
    const bProfile = await store.findCurrentProfile(userB);
    expect(bProfile?.accounts).toHaveLength(0);
    expect(bProfile?.enquiries).toHaveLength(0);
  });
});
