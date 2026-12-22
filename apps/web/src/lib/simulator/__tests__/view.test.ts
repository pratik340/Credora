import { describe, expect, it } from 'vitest';
import { serializeEngineInput, parseSerializedInput } from '../view';
import type { ProfileInput } from '@credora/engine';

/**
 * The simulator's server → client money boundary: BigInt paise leave as
 * base-10 strings and parse back digit-exact — a JSON.stringify of the
 * serialized form never throws and never carries a number for money.
 */

const ENGINE_INPUT: ProfileInput = {
  accounts: [
    {
      id: 'card_1',
      type: 'CREDIT_CARD',
      creditLimitPaise: 1_000_000n,
      currentBalancePaise: 800_000n,
      status: 'ACTIVE',
      openedOn: '2022-01-01',
    },
    {
      id: 'loan_1',
      type: 'HOME_LOAN',
      creditLimitPaise: null,
      currentBalancePaise: 4_500_000_000_000n, // beyond ₹9 crore — exactness matters
      status: 'ACTIVE',
      openedOn: '2021-06-01',
    },
  ],
  payments: [{ accountId: 'card_1', dueOn: '2026-01-05', status: 'ON_TIME' }],
  enquiries: [{ id: 'enq_1', requestedOn: '2026-10-01', purpose: 'CREDIT_CARD' }],
  asOf: '2026-12-21T00:00:00.000Z',
};

describe('serializeEngineInput / parseSerializedInput', () => {
  it('round-trips BigInt paise exactly — huge balances included', () => {
    const serialized = serializeEngineInput(ENGINE_INPUT);
    const parsed = parseSerializedInput(serialized);
    expect(parsed).toEqual(ENGINE_INPUT); // deep-equal: identical BigInts, dates, enums
  });

  it('serializes money as base-10 strings and nothing else numeric', () => {
    const serialized = JSON.parse(JSON.stringify(serializeEngineInput(ENGINE_INPUT)));
    expect(serialized.accounts[0].creditLimitPaise).toBe('1000000');
    expect(serialized.accounts[0].currentBalancePaise).toBe('800000');
    expect(serialized.accounts[1].currentBalancePaise).toBe('4500000000000');
    // JSON.stringify of raw BigInt would have thrown before this point —
    // the serialized shape is plain JSON by construction.
    expect(() => JSON.stringify(serialized)).not.toThrow();
  });

  it('preserves null limits and balances through the round trip', () => {
    const withNulls: ProfileInput = {
      ...ENGINE_INPUT,
      accounts: [{ ...ENGINE_INPUT.accounts[0]!, creditLimitPaise: null, currentBalancePaise: null }],
    };
    const parsed = parseSerializedInput(JSON.parse(JSON.stringify(serializeEngineInput(withNulls))));
    expect(parsed.accounts[0]!.creditLimitPaise).toBeNull();
    expect(parsed.accounts[0]!.currentBalancePaise).toBeNull();
  });
});
