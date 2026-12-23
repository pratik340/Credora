import { describe, expect, it } from 'vitest';
import type { ExportUserRow } from '../export-shape';
import { buildDataExport, exportUserSelect } from '../export-shape';

/**
 * Unit tests for the pure export mapper: money crosses the JSON boundary as
 * base-10 strings (never BigInt, never a JSON number), dates are ISO
 * strings, and no credential material (password hash, tokens, session
 * version) appears anywhere in the document.
 */

const now = new Date('2026-12-23T10:00:00Z');

function rowFixture(): ExportUserRow {
  return {
    email: 'user@example.com',
    phone: '+919812345678',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    emailVerifiedAt: new Date('2026-01-01T00:10:00Z'),
    consents: [
      {
        kind: 'TERMS',
        grantedAt: new Date('2026-01-01T00:05:00Z'),
        revokedAt: null,
      },
      {
        kind: 'PRIVACY',
        grantedAt: new Date('2026-01-01T00:05:00Z'),
        revokedAt: new Date('2026-06-01T00:00:00Z'),
      },
    ],
    profiles: [
      {
        id: 'profile_user',
        source: 'USER_ENTERED',
        isCurrent: true,
        score: 720,
        scoreBand: 'GOOD',
        isThinFile: false,
        monthlyIncomePaise: 123456789n,
        createdAt: new Date('2026-02-01T00:00:00Z'),
        accounts: [
          {
            id: 'account_1',
            type: 'CREDIT_CARD',
            lender: 'Sample Bank',
            creditLimitPaise: 50000000n,
            currentBalancePaise: 999999999999n,
            openedOn: new Date('2024-06-01T00:00:00Z'),
            tenureMonths: null,
            monthlyEmiPaise: null,
            status: 'ACTIVE',
            statusChangedOn: null,
            payments: [
              {
                id: 'payment_1',
                dueOn: new Date('2026-11-05T00:00:00Z'),
                status: 'ON_TIME',
                daysLate: 0,
                amountPaise: 123450n,
                reportedOn: null,
                resolvedAt: null,
              },
            ],
          },
        ],
        enquiries: [
          {
            id: 'enquiry_1',
            requestedOn: new Date('2026-10-01T00:00:00Z'),
            purpose: 'CREDIT_CARD',
            lender: 'Other Bank',
          },
        ],
        snapshots: [
          {
            id: 'snapshot_1',
            capturedAt: new Date('2026-12-01T00:00:00Z'),
            engineVersion: '1.0.0-p1',
            summaryJson: { strength: 72 },
          },
        ],
        actionPlans: [
          {
            id: 'plan_1',
            status: 'IN_PROGRESS',
            engineVersion: '1.0.0-p1',
            generatedAt: new Date('2026-12-01T00:00:00Z'),
            createdAt: new Date('2026-12-01T00:00:00Z'),
            items: [
              {
                id: 'item_1',
                kind: 'REDUCE_UTILIZATION',
                priority: 1,
                expectedImpact: 'high leverage',
                rationale: 'Aggregate utilization is above 50%.',
                status: 'PENDING',
                resolvedAt: null,
                payDownPaise: 20000000n,
                ruleId: 'ACT-001',
              },
            ],
          },
        ],
        reportChecks: [
          {
            id: 'check_1',
            checkedAt: new Date('2026-12-02T00:00:00Z'),
            findingsJson: [],
          },
        ],
      },
      {
        id: 'profile_demo',
        source: 'DEMO',
        isCurrent: false,
        score: null,
        scoreBand: null,
        isThinFile: true,
        monthlyIncomePaise: null,
        createdAt: new Date('2026-01-15T00:00:00Z'),
        accounts: [],
        enquiries: [],
        snapshots: [],
        actionPlans: [],
        reportChecks: [],
      },
    ],
  } as ExportUserRow;
}

/** Indexed fixture access that satisfies noUncheckedIndexedAccess honestly. */
function must<T>(item: T | undefined): T {
  if (item === undefined) throw new Error('fixture item missing');
  return item;
}

describe('buildDataExport', () => {
  it('serializes every paise amount as a base-10 string', () => {
    const doc = buildDataExport(rowFixture(), now);
    const profile = must(doc.profiles[0]);
    const account = must(profile.accounts[0]);
    expect(profile.monthlyIncomePaise).toBe('123456789');
    expect(account.creditLimitPaise).toBe('50000000');
    expect(account.currentBalancePaise).toBe('999999999999');
    expect(must(account.payments[0]).amountPaise).toBe('123450');
    expect(must(must(profile.actionPlans[0]).items[0]).payDownPaise).toBe('20000000');
    expect(must(doc.profiles[1]).monthlyIncomePaise).toBeNull();
  });

  it('produces a document JSON.stringify can serialize (no BigInt, no Date)', () => {
    const json = JSON.stringify(buildDataExport(rowFixture(), now));
    expect(() => JSON.parse(json)).not.toThrow();
  });

  it('contains only the user’s own credit data — never credentials', () => {
    const json = JSON.stringify(buildDataExport(rowFixture(), now));
    expect(json).not.toContain('passwordHash');
    expect(json).not.toContain('sessionVersion');
    expect(json).not.toContain('tokenHash');
  });

  it('exports the consent trail with kind, ISO grantedAt, and null revokedAt when unset', () => {
    const doc = buildDataExport(rowFixture(), now);
    expect(doc.consents).toEqual([
      { kind: 'TERMS', grantedAt: '2026-01-01T00:05:00.000Z', revokedAt: null },
      { kind: 'PRIVACY', grantedAt: '2026-01-01T00:05:00.000Z', revokedAt: '2026-06-01T00:00:00.000Z' },
    ]);
    const json = JSON.stringify(doc);
    expect(json).not.toContain('passwordHash');
    expect(json).not.toContain('tokenHash');
  });

  it('exports the user object with phone and emailVerifiedAt, never credentials', () => {
    const doc = buildDataExport(rowFixture(), now);
    expect(doc.user).toEqual({
      email: 'user@example.com',
      phone: '+919812345678',
      createdAt: '2026-01-01T00:00:00.000Z',
      emailVerifiedAt: '2026-01-01T00:10:00.000Z',
    });
    const unverified = buildDataExport(
      { ...rowFixture(), phone: null, emailVerifiedAt: null },
      now,
    );
    expect(unverified.user.phone).toBeNull();
    expect(unverified.user.emailVerifiedAt).toBeNull();
    const json = JSON.stringify(doc);
    expect(json).not.toContain('passwordHash');
    expect(json).not.toContain('sessionVersion');
    expect(json).not.toContain('tokenHash');
  });

  it('serializes dates as ISO strings', () => {
    const doc = buildDataExport(rowFixture(), now);
    expect(doc.exportedAt).toBe('2026-12-23T10:00:00.000Z');
    expect(doc.user.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(must(must(must(doc.profiles[0]).accounts[0]).payments[0]).dueOn).toBe('2026-11-05T00:00:00.000Z');
    expect(must(must(doc.profiles[0]).accounts[0]).openedOn).toBe('2024-06-01T00:00:00.000Z');
  });

  it('includes both USER_ENTERED and DEMO profiles with their source labels', () => {
    const doc = buildDataExport(rowFixture(), now);
    expect(doc.profiles.map((p) => p.source)).toEqual(['USER_ENTERED', 'DEMO']);
    expect(doc.formatVersion).toBe(1);
  });

  it('passes engine JSON payloads through untouched', () => {
    const doc = buildDataExport(rowFixture(), now);
    const profile = must(doc.profiles[0]);
    expect(must(profile.snapshots[0]).summaryJson).toEqual({ strength: 72 });
    expect(must(profile.reportChecks[0]).findingsJson).toEqual([]);
  });

  it('the select shape exports user fields, consent trail, and profile data only', () => {
    const keys = Object.keys(exportUserSelect);
    expect(keys).toEqual(['email', 'phone', 'createdAt', 'emailVerifiedAt', 'consents', 'profiles']);
    const consentKeys = Object.keys((exportUserSelect.consents as { select: object }).select);
    expect(consentKeys).toEqual(['kind', 'grantedAt', 'revokedAt']);
  });
});
