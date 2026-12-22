import { describe, expect, it } from 'vitest';
import { reportCheckInputSchema } from '../report-check';

/**
 * Boundary tests for the P4 report-checker schemas. Inconsistent report
 * values (negative days-past-due, closure date on an ACTIVE account) are
 * deliberately ACCEPTED — the engine's RC-* rules flag them as findings;
 * only structural garbage is rejected.
 */

const validInput = {
  reportFullName: 'Pavan Shinde',
  reportDateOfBirth: '1990-05-15',
  profileFullName: 'Pavan Shinde',
  profileDateOfBirth: '1990-05-15',
  accounts: [
    {
      id: 'A1',
      type: 'CREDIT_CARD',
      status: 'ACTIVE',
      lender: 'HDFC Bank',
      creditLimit: '150000',
      currentBalance: '45000',
      openedOn: '2022-03-10',
      closedOn: null,
    },
  ],
  payments: [{ accountId: 'A1', dueOn: '2026-11-05', status: 'LATE_30', daysLate: '20' }],
};

describe('report-check input schema', () => {
  it('accepts a fully-populated valid payload', () => {
    const result = reportCheckInputSchema.safeParse(validInput);
    expect(result.success).toBe(true);
  });

  it('accepts an empty check (no accounts, payments, or personal details)', () => {
    const result = reportCheckInputSchema.safeParse({
      reportFullName: null,
      reportDateOfBirth: null,
      profileFullName: null,
      profileDateOfBirth: null,
      accounts: [],
      payments: [],
    });
    expect(result.success).toBe(true);
  });

  it('rejects unknown keys outright (strict — a smuggled panNumber field fails)', () => {
    const result = reportCheckInputSchema.safeParse({
      ...validInput,
      panNumber: 'ABCDE1234F',
    });
    expect(result.success).toBe(false);
  });

  it.each([
    ['PAN in the name', { ...validInput, reportFullName: 'ABCDE1234F' }],
    ['Aadhaar-shaped lender', { ...validInput, accounts: [{ ...validInput.accounts[0], lender: '432187651234' }] }],
    ['card-number-shaped name', { ...validInput, profileFullName: '4111111111111111' }],
  ])('rejects identity-document-shaped text: %s', (_name, payload) => {
    const result = reportCheckInputSchema.safeParse(payload);
    expect(result.success).toBe(false);
  });

  it('rejects impossible calendar dates (2026-02-30) even though the shape matches', () => {
    const result = reportCheckInputSchema.safeParse({
      ...validInput,
      reportDateOfBirth: '2026-02-30',
    });
    expect(result.success).toBe(false);
  });

  it('rejects non-calendar date shapes (month 13)', () => {
    const result = reportCheckInputSchema.safeParse({
      ...validInput,
      profileDateOfBirth: '1990-13-01',
    });
    expect(result.success).toBe(false);
  });

  it('rejects malformed money in the limit/balance fields', () => {
    const result = reportCheckInputSchema.safeParse({
      ...validInput,
      accounts: [{ ...validInput.accounts[0], currentBalance: '1,50,000' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a payment referencing an account that was not entered', () => {
    const result = reportCheckInputSchema.safeParse({
      ...validInput,
      payments: [{ accountId: 'A9', dueOn: '2026-11-05', status: 'ON_TIME', daysLate: null }],
    });
    expect(result.success).toBe(false);
  });

  it('ACCEPTS a negative days-past-due — RC-DPD-002 finding material, not a boundary rejection', () => {
    const result = reportCheckInputSchema.safeParse({
      ...validInput,
      payments: [{ accountId: 'A1', dueOn: '2026-11-05', status: 'ON_TIME', daysLate: '-5' }],
    });
    expect(result.success).toBe(true);
  });

  it('ACCEPTS a fractional days-past-due — RC-DPD-002 finding material', () => {
    const result = reportCheckInputSchema.safeParse({
      ...validInput,
      payments: [{ accountId: 'A1', dueOn: '2026-11-05', status: 'LATE_30', daysLate: '12.5' }],
    });
    expect(result.success).toBe(true);
  });

  it('rejects a days-past-due value that is not a number at all', () => {
    const result = reportCheckInputSchema.safeParse({
      ...validInput,
      payments: [{ ...validInput.payments[0], daysLate: 'twenty' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a wrong enum value for account status', () => {
    const result = reportCheckInputSchema.safeParse({
      ...validInput,
      accounts: [{ ...validInput.accounts[0], status: 'FROZEN' }],
    });
    expect(result.success).toBe(false);
  });
});
