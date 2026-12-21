import { describe, expect, it } from 'vitest';
import { rupeeStringToPaise, formatInr, bureauScoreBand } from '@/lib/profile/format';
import {
  accountInputSchema,
  enquiryInputSchema,
  paymentInputSchema,
  profileBasicsSchema,
  rupeeAmountSchema,
} from '@/schemas/profile';

/** Zod boundary tests (blueprint security posture + §7 money contract). */

describe('profileBasicsSchema', () => {
  it('accepts the 300 and 900 boundaries and a plain profile', () => {
    expect(profileBasicsSchema.safeParse({ score: 300, isThinFile: false, monthlyIncome: null }).success).toBe(true);
    expect(profileBasicsSchema.safeParse({ score: 900, isThinFile: false, monthlyIncome: '45000' }).success).toBe(true);
  });

  it('rejects out-of-range scores (299, 901) and non-integers', () => {
    expect(profileBasicsSchema.safeParse({ score: 299, isThinFile: false, monthlyIncome: null }).success).toBe(false);
    expect(profileBasicsSchema.safeParse({ score: 901, isThinFile: false, monthlyIncome: null }).success).toBe(false);
    expect(profileBasicsSchema.safeParse({ score: 720.5, isThinFile: false, monthlyIncome: null }).success).toBe(false);
  });

  it('rejects PAN/Aadhaar-shaped unknown fields outright (strict objects)', () => {
    const withPan = profileBasicsSchema.safeParse({
      score: 720,
      isThinFile: false,
      monthlyIncome: null,
      panNumber: 'ABCDE1234F',
    });
    expect(withPan.success).toBe(false);
    const withAadhaar = profileBasicsSchema.safeParse({
      score: 720,
      isThinFile: false,
      monthlyIncome: null,
      aadhaarNumber: '234123412345',
    });
    expect(withAadhaar.success).toBe(false);
  });

  it('rejects money as a JSON number — only rupee decimal strings', () => {
    expect(profileBasicsSchema.safeParse({ score: null, isThinFile: false, monthlyIncome: 45000 }).success).toBe(false);
    expect(profileBasicsSchema.safeParse({ score: null, isThinFile: false, monthlyIncome: '-5' }).success).toBe(false);
    expect(profileBasicsSchema.safeParse({ score: null, isThinFile: false, monthlyIncome: '45000.999' }).success).toBe(false);
    expect(rupeeAmountSchema.safeParse('45000.50').success).toBe(true);
  });
});

describe('accountInputSchema', () => {
  const base = {
    lender: 'HDFC',
    currentBalance: '42000',
    openedOn: '2023-04-01',
    tenureMonths: null,
    monthlyEmi: null,
    status: 'ACTIVE',
  };

  it('requires a credit limit on revolving accounts', () => {
    expect(accountInputSchema.safeParse({ ...base, type: 'CREDIT_CARD', creditLimit: '100000' }).success).toBe(true);
    expect(accountInputSchema.safeParse({ ...base, type: 'BNPL', creditLimit: null }).success).toBe(false);
    expect(accountInputSchema.safeParse({ ...base, type: 'CREDIT_CARD', creditLimit: null }).success).toBe(false);
  });

  it('allows term loans without a limit and rejects negative money', () => {
    expect(accountInputSchema.safeParse({ ...base, type: 'HOME_LOAN', creditLimit: null, monthlyEmi: '32500.75' }).success).toBe(true);
    expect(accountInputSchema.safeParse({ ...base, type: 'HOME_LOAN', creditLimit: null, currentBalance: '-1' }).success).toBe(false);
  });

  it('rejects malformed dates and unknown keys', () => {
    expect(accountInputSchema.safeParse({ ...base, type: 'AUTO_LOAN', creditLimit: null, openedOn: '01-04-2023' }).success).toBe(false);
    expect(accountInputSchema.safeParse({ ...base, type: 'AUTO_LOAN', creditLimit: null, cardNumber: '4111111111111111' }).success).toBe(false);
  });
});

describe('paymentInputSchema and enquiryInputSchema', () => {
  it('validates payment shape', () => {
    expect(paymentInputSchema.safeParse({ accountId: 'acc1', dueOn: '2026-01-05', status: 'ON_TIME', daysLate: null, amount: '5000' }).success).toBe(true);
    expect(paymentInputSchema.safeParse({ accountId: '', dueOn: '2026-01-05', status: 'ON_TIME', daysLate: null, amount: null }).success).toBe(false);
    expect(paymentInputSchema.safeParse({ accountId: 'acc1', dueOn: '2026-13-05', status: 'ON_TIME', daysLate: null, amount: null }).success).toBe(false);
    expect(paymentInputSchema.safeParse({ accountId: 'acc1', dueOn: '2026-01-05', status: 'SETTLED', daysLate: null, amount: null }).success).toBe(false);
  });

  it('validates enquiry shape', () => {
    expect(enquiryInputSchema.safeParse({ requestedOn: '2026-06-01', purpose: 'CREDIT_CARD', lender: 'ICICI' }).success).toBe(true);
    expect(enquiryInputSchema.safeParse({ requestedOn: '2026-06-01', purpose: 'MORTGAGE', lender: null }).success).toBe(false);
  });
});

describe('money conversion and display', () => {
  it('converts rupee strings to exact BigInt paise', () => {
    expect(rupeeStringToPaise('1500')).toBe(150000n);
    expect(rupeeStringToPaise('1500.50')).toBe(150050n);
    expect(rupeeStringToPaise('0.05')).toBe(5n);
    expect(rupeeStringToPaise('0')).toBe(0n);
  });

  it('formats INR with Indian digit grouping at the display edge', () => {
    expect(formatInr(15000000n)).toContain('₹');
    expect(formatInr(15000000n)).toContain('1,50,000');
  });

  it('bands the bureau score deterministically, separate from Profile Strength bands', () => {
    expect(bureauScoreBand(890)).toBe('EXCELLENT');
    expect(bureauScoreBand(750)).toBe('EXCELLENT');
    expect(bureauScoreBand(710)).toBe('GOOD');
    expect(bureauScoreBand(660)).toBe('FAIR');
    expect(bureauScoreBand(560)).toBe('POOR');
    expect(bureauScoreBand(300)).toBe('BAD');
  });
});
