/**
 * Report-check tests: per-rule trigger/non-trigger, false-positive guards on
 * missing data, determinism, non-mutation, stable locators, and golden cases
 * (blueprint determinism contract, same shape as golden.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { reportCheck } from './report-check.js';
import { DEFAULT_RULES, ENGINE_VERSION } from './rules.js';
import type {
  ReportAccountInput,
  ReportCheckInput,
  ReportCheckResult,
  ReportFinding,
  ReportFindingLocator,
  ReportFindingRule,
  ReportPaymentInput,
} from './report-check.js';

const account = (overrides: Partial<ReportAccountInput> = {}): ReportAccountInput => ({
  id: 'acc-1',
  type: 'CREDIT_CARD',
  status: 'ACTIVE',
  lender: 'HDFC Bank',
  creditLimitPaise: 100_000n,
  currentBalancePaise: 10_000n,
  openedOn: '2021-12-01',
  closedOn: null,
  ...overrides,
});

const payment = (overrides: Partial<ReportPaymentInput> = {}): ReportPaymentInput => ({
  accountId: 'acc-1',
  dueOn: '2026-11-21',
  status: 'ON_TIME',
  daysLate: null,
  ...overrides,
});

const input = (overrides: Partial<ReportCheckInput> = {}): ReportCheckInput => ({
  reportPersonal: { fullName: 'Pavan Shinde', dateOfBirth: '1990-04-15' },
  profilePersonal: { fullName: 'Pavan Shinde', dateOfBirth: '1990-04-15' },
  accounts: [],
  payments: [],
  ...overrides,
});

const rulesOf = (result: { findings: ReportFinding[] }): ReportFindingRule[] =>
  result.findings.map((finding) => finding.rule);

describe('RC-DUP-001 duplicate accounts', () => {
  it('flags two accounts with the same lender, type and limit', () => {
    const result = reportCheck(
      input({
        accounts: [
          account({ id: 'a' }),
          account({ id: 'b', lender: ' hdfc   bank ' }), // case/spacing noise still matches
        ],
      }),
      DEFAULT_RULES,
    );
    expect(rulesOf(result)).toStrictEqual(['RC-DUP-001']);
    const finding = result.findings[0];
    expect(finding?.category).toBe('DUPLICATE_ACCOUNT');
    expect(finding?.severity).toBe('MEDIUM');
    expect(finding?.locator).toStrictEqual({
      section: 'ACCOUNTS',
      accountId: 'a',
      relatedAccountIds: ['b'],
    });
    expect(finding?.context).toStrictEqual({
      firstAccountId: 'a',
      secondAccountId: 'b',
      type: 'CREDIT_CARD',
      lender: 'HDFC Bank',
      creditLimitPaise: '100000',
    });
  });

  it('does not flag when lender, type or limit differ', () => {
    const result = reportCheck(
      input({
        accounts: [
          account({ id: 'a' }),
          account({ id: 'b', lender: 'ICICI Bank' }),
          account({ id: 'c', type: 'PERSONAL_LOAN' }),
          account({ id: 'd', creditLimitPaise: 200_000n }),
        ],
      }),
      DEFAULT_RULES,
    );
    expect(result.findings).toHaveLength(0);
  });

  it('never treats missing data as matching data', () => {
    const result = reportCheck(
      input({
        accounts: [
          account({ id: 'a', creditLimitPaise: null }),
          account({ id: 'b', creditLimitPaise: null }),
          account({ id: 'c', lender: null }),
          account({ id: 'd', lender: null }),
          account({ id: 'e', lender: '  ' }),
          account({ id: 'f', lender: '  ' }),
        ],
      }),
      DEFAULT_RULES,
    );
    expect(result.findings).toHaveLength(0);
  });

  it('reports one stable finding per duplicate pair', () => {
    const result = reportCheck(
      input({
        accounts: [account({ id: 'a' }), account({ id: 'b' }), account({ id: 'c' })],
      }),
      DEFAULT_RULES,
    );
    expect(rulesOf(result)).toStrictEqual([
      'RC-DUP-001',
      'RC-DUP-001',
      'RC-DUP-001',
    ]);
    expect(result.findings.map((finding) => finding.locator)).toStrictEqual([
      { section: 'ACCOUNTS', accountId: 'a', relatedAccountIds: ['b'] },
      { section: 'ACCOUNTS', accountId: 'a', relatedAccountIds: ['c'] },
      { section: 'ACCOUNTS', accountId: 'b', relatedAccountIds: ['c'] },
    ]);
  });
});

describe('RC-DPD-001 / RC-DPD-002 DPD anomalies', () => {
  it('flags a daysLate value outside the status bucket', () => {
    const result = reportCheck(
      input({ payments: [payment({ status: 'LATE_30', daysLate: 45 })] }),
      DEFAULT_RULES,
    );
    expect(rulesOf(result)).toStrictEqual(['RC-DPD-001']);
    const finding = result.findings[0];
    expect(finding?.severity).toBe('HIGH');
    expect(finding?.locator).toStrictEqual({
      section: 'PAYMENTS',
      accountId: 'acc-1',
      paymentDueOn: '2026-11-21',
      field: 'daysLate',
    });
    expect(finding?.context).toStrictEqual({ daysLate: 45, status: 'LATE_30' });
  });

  it('flags ON_TIME with any days-past-due, at every bucket boundary', () => {
    // 0 fits ON_TIME; 3 does not. 30 fits LATE_30; 31 does not. 61+ fits LATE_90_PLUS.
    expect(
      reportCheck(input({ payments: [payment({ daysLate: 0 })] }), DEFAULT_RULES).findings,
    ).toHaveLength(0);
    expect(
      rulesOf(reportCheck(input({ payments: [payment({ daysLate: 3 })] }), DEFAULT_RULES)),
    ).toStrictEqual(['RC-DPD-001']);
    expect(
      reportCheck(input({ payments: [payment({ status: 'LATE_30', daysLate: 30 })] }), DEFAULT_RULES)
        .findings,
    ).toHaveLength(0);
    expect(
      reportCheck(input({ payments: [payment({ status: 'LATE_60', daysLate: 31 })] }), DEFAULT_RULES)
        .findings,
    ).toHaveLength(0);
    expect(
      reportCheck(
        input({ payments: [payment({ status: 'LATE_90_PLUS', daysLate: 61 })] }),
        DEFAULT_RULES,
      ).findings,
    ).toHaveLength(0);
    expect(
      reportCheck(
        input({ payments: [payment({ status: 'LATE_90_PLUS', daysLate: 400 })] }),
        DEFAULT_RULES,
      ).findings,
    ).toHaveLength(0);
  });

  it('never checks MISSED against a daysLate range (never paid)', () => {
    const result = reportCheck(
      input({ payments: [payment({ status: 'MISSED', daysLate: 500 })] }),
      DEFAULT_RULES,
    );
    expect(result.findings).toHaveLength(0);
  });

  it('flags negative and non-integer daysLate values', () => {
    expect(
      rulesOf(reportCheck(input({ payments: [payment({ daysLate: -1 })] }), DEFAULT_RULES)),
    ).toStrictEqual(['RC-DPD-002']);
    expect(
      rulesOf(reportCheck(input({ payments: [payment({ daysLate: 2.5 })] }), DEFAULT_RULES)),
    ).toStrictEqual(['RC-DPD-002']);
    const finding = reportCheck(
      input({ payments: [payment({ daysLate: -1 })] }),
      DEFAULT_RULES,
    ).findings[0];
    expect(finding?.severity).toBe('MEDIUM');
  });

  it('preserves non-finite daysLate values in JSON-safe context (regression: NaN/Infinity serialize as null)', () => {
    for (const [daysLate, expected] of [
      [Number.NaN, 'NaN'],
      [Number.POSITIVE_INFINITY, 'Infinity'],
      [Number.NEGATIVE_INFINITY, '-Infinity'],
    ] as const) {
      const result = reportCheck(
        input({ payments: [payment({ daysLate })] }),
        DEFAULT_RULES,
      );
      expect(rulesOf(result)).toStrictEqual(['RC-DPD-002']);
      const finding = result.findings[0];
      expect(finding?.context).toStrictEqual({ daysLate: expected, status: 'ON_TIME' });
      // The observed value survives a real JSON round trip instead of becoming null.
      const roundTripped = JSON.parse(JSON.stringify(finding)) as {
        context: { daysLate: unknown };
      };
      expect(roundTripped.context.daysLate).toBe(expected);
    }
  });

  it('treats an unreported daysLate value as nothing to check', () => {
    const result = reportCheck(
      input({ payments: [payment({ daysLate: null }), payment({ status: 'LATE_60' })] }),
      DEFAULT_RULES,
    );
    expect(result.findings).toHaveLength(0);
  });
});

describe('RC-STAT-001 / RC-STAT-002 closed vs open conflicts', () => {
  it('flags ACTIVE with a closure date', () => {
    const result = reportCheck(
      input({ accounts: [account({ closedOn: '2025-06-30' })] }),
      DEFAULT_RULES,
    );
    expect(rulesOf(result)).toStrictEqual(['RC-STAT-001']);
    const finding = result.findings[0];
    expect(finding?.locator).toStrictEqual({
      section: 'ACCOUNTS',
      accountId: 'acc-1',
      field: 'status',
    });
    expect(finding?.context).toStrictEqual({ status: 'ACTIVE', closedOn: '2025-06-30' });
  });

  it('does not flag closed/settled accounts with a closure date, or ACTIVE without one', () => {
    const result = reportCheck(
      input({
        accounts: [
          account({ id: 'closed', status: 'CLOSED', closedOn: '2025-06-30', lender: 'ICICI Bank' }),
          account({ id: 'settled', status: 'SETTLED', closedOn: '2025-06-30', lender: 'Axis Bank' }),
          account({ id: 'written', status: 'WRITTEN_OFF', closedOn: '2025-06-30', lender: 'SBI' }),
          account({ id: 'open', lender: 'Kotak Bank' }),
        ],
      }),
      DEFAULT_RULES,
    );
    expect(result.findings).toHaveLength(0);
  });

  it('flags payments due after the closure date of a non-active account', () => {
    const result = reportCheck(
      input({
        accounts: [account({ id: 'loan', status: 'CLOSED', closedOn: '2025-06-30' })],
        payments: [
          payment({ accountId: 'loan', dueOn: '2025-06-30' }), // closure day itself is fine
          payment({ accountId: 'loan', dueOn: '2025-07-01' }), // after closure — conflict
          payment({ accountId: 'other', dueOn: '2026-01-01' }), // another account — irrelevant
        ],
      }),
      DEFAULT_RULES,
    );
    expect(rulesOf(result)).toStrictEqual(['RC-STAT-002']);
    const finding = result.findings[0];
    expect(finding?.locator).toStrictEqual({
      section: 'PAYMENTS',
      accountId: 'loan',
      paymentDueOn: '2025-07-01',
    });
  });

  it('does not flag post-closure payments when the closure date is absent', () => {
    const result = reportCheck(
      input({
        accounts: [account({ id: 'loan', status: 'CLOSED', closedOn: null })],
        payments: [payment({ accountId: 'loan', dueOn: '2026-07-01' })],
      }),
      DEFAULT_RULES,
    );
    expect(result.findings).toHaveLength(0);
  });
});

describe('RC-PERSONAL-001 / RC-PERSONAL-002 personal details', () => {
  it('flags genuinely different names at LOW severity', () => {
    const result = reportCheck(
      input({ profilePersonal: { fullName: 'Priya Shinde' } }),
      DEFAULT_RULES,
    );
    expect(rulesOf(result)).toStrictEqual(['RC-PERSONAL-001']);
    expect(result.findings[0]?.severity).toBe('LOW');
    expect(result.findings[0]?.locator).toStrictEqual({
      section: 'PERSONAL_DETAILS',
      field: 'fullName',
    });
  });

  it('never flags name variants: case, spacing, token order, shortened forms', () => {
    for (const profileName of [
      'pavan shinde', // case
      'Pavan  Shinde ', // spacing
      'Shinde Pavan', // token order
      'Pavan', // shortened
      'Pavan Shinde Kumar', // profile superset
    ]) {
      const result = reportCheck(
        input({ profilePersonal: { fullName: profileName } }),
        DEFAULT_RULES,
      );
      expect(result.findings, profileName).toHaveLength(0);
    }
  });

  it('skips the name check when either side is missing or blank', () => {
    for (const overrides of [
      { reportPersonal: { fullName: null } },
      { profilePersonal: { fullName: null } },
      { reportPersonal: { fullName: '   ' } },
      { profilePersonal: { fullName: '' } },
      { reportPersonal: {}, profilePersonal: {} },
    ]) {
      const result = reportCheck(input(overrides), DEFAULT_RULES);
      expect(result.findings, JSON.stringify(overrides)).toHaveLength(0);
    }
  });

  it('flags a different date of birth at HIGH severity', () => {
    const result = reportCheck(
      input({ profilePersonal: { dateOfBirth: '1990-04-16' } }),
      DEFAULT_RULES,
    );
    expect(rulesOf(result)).toStrictEqual(['RC-PERSONAL-002']);
    expect(result.findings[0]?.severity).toBe('HIGH');
    expect(result.findings[0]?.locator).toStrictEqual({
      section: 'PERSONAL_DETAILS',
      field: 'dateOfBirth',
    });
  });

  it('treats equal instants as the same date and skips when either side is missing', () => {
    expect(
      reportCheck(
        input({ reportPersonal: { dateOfBirth: '1990-04-15T00:00:00Z' } }),
        DEFAULT_RULES,
      ).findings,
    ).toHaveLength(0);
    expect(
      reportCheck(input({ reportPersonal: { dateOfBirth: null } }), DEFAULT_RULES).findings,
    ).toHaveLength(0);
    expect(
      reportCheck(input({ profilePersonal: {} }), DEFAULT_RULES).findings,
    ).toHaveLength(0);
  });
});

describe('multiple findings coexist', () => {
  it('reports every triggered rule in the deterministic family order', () => {
    const result = reportCheck(
      input({
        reportPersonal: { fullName: 'Pavan Shinde', dateOfBirth: '1990-04-15' },
        profilePersonal: { fullName: 'Priya Shinde', dateOfBirth: '1991-01-01' },
        accounts: [
          // a and b are duplicates (same lender/type/limit); a also carries the
          // ACTIVE-with-closure-date conflict, b the post-closure payment.
          account({ id: 'a', closedOn: '2025-06-30' }), // RC-DUP-001 + RC-STAT-001
          account({ id: 'b', status: 'CLOSED', closedOn: '2025-01-31' }), // RC-DUP-001 + RC-STAT-002
        ],
        payments: [
          payment({ accountId: 'a', status: 'LATE_30', daysLate: 45 }), // RC-DPD-001
          payment({ accountId: 'a', daysLate: -3 }), // RC-DPD-002
          payment({ accountId: 'b', dueOn: '2025-02-15' }), // after b's closure (RC-STAT-002)
        ],
      }),
      DEFAULT_RULES,
    );
    expect(rulesOf(result)).toStrictEqual([
      'RC-DUP-001',
      'RC-DPD-001',
      'RC-DPD-002',
      'RC-STAT-001',
      'RC-STAT-002',
      'RC-PERSONAL-001',
      'RC-PERSONAL-002',
    ]);
  });
});

describe('missing and empty inputs', () => {
  it('produces zero findings for an empty report and still traces what was checked', () => {
    const result = reportCheck(
      input({
        reportPersonal: {},
        profilePersonal: {},
        accounts: [],
        payments: [],
      }),
      DEFAULT_RULES,
    );
    expect(result.findings).toHaveLength(0);
    expect(result.trace.map((entry) => entry.output)).toStrictEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(result.engineVersion).toBe(ENGINE_VERSION);
  });
});

describe('determinism and purity contract', () => {
  const messy = input({
    reportPersonal: { fullName: 'Pavan Shinde', dateOfBirth: '1990-04-15' },
    profilePersonal: { fullName: 'Priya Shinde', dateOfBirth: '1991-01-01' },
    accounts: [
      account({ id: 'a', closedOn: '2025-06-30' }),
      account({ id: 'b' }),
      account({ id: 'c', status: 'SETTLED', closedOn: '2025-03-01', creditLimitPaise: null }),
    ],
    payments: [
      payment({ accountId: 'a', status: 'LATE_30', daysLate: 45 }),
      payment({ accountId: 'b', dueOn: '2026-01-01' }),
      payment({ accountId: 'c', status: 'MISSED', daysLate: null }),
    ],
  });

  it('replays deep-equal across repeated calls', () => {
    expect(reportCheck(messy, DEFAULT_RULES)).toStrictEqual(reportCheck(messy, DEFAULT_RULES));
  });

  it('serializes byte-for-byte identically across repeated calls', () => {
    const first = JSON.stringify(reportCheck(messy, DEFAULT_RULES));
    const second = JSON.stringify(reportCheck(messy, DEFAULT_RULES));
    expect(first).toBe(second);
    // Findings never carry BigInt, so they are JSON-safe without a serializer.
    expect(first).not.toContain('undefined');
  });

  it('does not mutate the caller’s input', () => {
    const snapshot = structuredClone(messy);
    Object.freeze(messy);
    reportCheck(messy, DEFAULT_RULES);
    expect(messy).toStrictEqual(snapshot);
  });

  it('keeps rule IDs and locators stable across calls', () => {
    const locators = (result: { findings: ReportFinding[] }): Array<{ rule: ReportFindingRule; locator: ReportFindingLocator }> =>
      result.findings.map((finding) => ({ rule: finding.rule, locator: finding.locator }));
    expect(locators(reportCheck(messy, DEFAULT_RULES))).toStrictEqual(
      locators(reportCheck(messy, DEFAULT_RULES)),
    );
  });
});

describe('copy guard (anti-claim invariant)', () => {
  it('never claims bureau verification or guaranteed fixes in finding copy', () => {
    const result = reportCheck(
      input({
        reportPersonal: { fullName: 'Pavan Shinde', dateOfBirth: '1990-04-15' },
        profilePersonal: { fullName: 'Priya Shinde', dateOfBirth: '1991-01-01' },
        accounts: [account({ id: 'a', closedOn: '2025-06-30' }), account({ id: 'b' })],
        payments: [payment({ accountId: 'a', status: 'LATE_30', daysLate: 45 })],
      }),
      DEFAULT_RULES,
    );
    for (const finding of result.findings) {
      expect(finding.message).not.toMatch(/bureau|cibil|guarantee|verified|fetch your score/i);
      expect(finding.kind).toBe('OBSERVED_INCONSISTENCY');
    }
  });
});

describe('impossible calendar dates reject via the existing error path', () => {
  it('rejects an impossible date of birth in the personal-details check', () => {
    const result = (): ReportCheckResult =>
      reportCheck(
        input({ reportPersonal: { dateOfBirth: '2025-02-30' } }),
        DEFAULT_RULES,
      );
    expect(result).toThrowError('Invalid ISO date: "2025-02-30"');
  });

  it('rejects an impossible closure date in the status checks', () => {
    // The closure date is parsed in the post-closure payment check, which only
    // runs for non-ACTIVE accounts — so use CLOSED, not the default ACTIVE.
    const result = (): ReportCheckResult =>
      reportCheck(
        input({
          accounts: [account({ id: 'loan', status: 'CLOSED', closedOn: '2023-02-29', lender: 'SBI' })],
          payments: [payment({ accountId: 'loan', dueOn: '2025-01-15' })],
        }),
        DEFAULT_RULES,
      );
    expect(result).toThrowError('Invalid ISO date: "2023-02-29"');
  });

  it('rejects an impossible payment due date in the post-closure check', () => {
    const result = (): ReportCheckResult =>
      reportCheck(
        input({
          accounts: [account({ id: 'loan', status: 'CLOSED', closedOn: '2025-01-31', lender: 'SBI' })],
          payments: [payment({ accountId: 'loan', dueOn: '2025-04-31' })],
        }),
        DEFAULT_RULES,
      );
    expect(result).toThrowError('Invalid ISO date: "2025-04-31"');
  });
});

describe('golden report cases (blueprint determinism contract)', () => {
  it('clean report → zero findings, full trace', () => {
    const clean = input({
      reportPersonal: { fullName: 'Pavan Shinde', dateOfBirth: '1990-04-15' },
      profilePersonal: { fullName: 'Pavan Shinde', dateOfBirth: '1990-04-15' },
      accounts: [
        account({ id: 'card', status: 'ACTIVE', closedOn: null }),
        account({
          id: 'loan',
          type: 'PERSONAL_LOAN',
          status: 'CLOSED',
          lender: 'Bajaj Finance',
          creditLimitPaise: null,
          closedOn: '2025-01-10',
        }),
      ],
      payments: [
        payment({ accountId: 'card', dueOn: '2025-01-10', status: 'ON_TIME' }),
        payment({ accountId: 'loan', dueOn: '2024-12-10', status: 'LATE_60', daysLate: 45 }),
      ],
    });
    expect(reportCheck(clean, DEFAULT_RULES)).toStrictEqual({
      findings: [],
      trace: [
        {
          rule: 'RC-DUP-001',
          message: 'Checked every pair of entered accounts for same lender + type + equal reported limit.',
          inputs: { accountCount: 2, pairsChecked: 1 },
          formula: 'duplicate when normalized lender AND type match AND both reported limits exist and are equal',
          output: 0,
        },
        {
          rule: 'RC-DPD-001',
          message: 'Checked each reported days-past-due value against the range its payment-status bucket covers.',
          inputs: { paymentCount: 2 },
          formula: 'anomaly when daysLate falls outside the status bucket range (MISSED: no range to check)',
          output: 0,
        },
        {
          rule: 'RC-DPD-002',
          message: 'Checked each reported days-past-due value for being a whole number ≥ 0.',
          inputs: { paymentCount: 2 },
          formula: 'anomaly when daysLate is negative or not an integer',
          output: 0,
        },
        {
          rule: 'RC-STAT-001',
          message: 'Checked each account for a closure date reported while the status is still ACTIVE.',
          inputs: { accountCount: 2 },
          formula: 'conflict when status = ACTIVE AND closedOn is present',
          output: 0,
        },
        {
          rule: 'RC-STAT-002',
          message: 'Checked each non-active account for payments due after its closure date.',
          inputs: { accountCount: 2, paymentCount: 2 },
          formula: 'conflict when status ≠ ACTIVE AND closedOn is present AND a payment dueOn is after closedOn',
          output: 0,
        },
        {
          rule: 'RC-PERSONAL-001',
          message: 'Compared the report name against the profile name (ignoring case, spacing, token order and shortened forms).',
          inputs: { reportNamePresent: true, profileNamePresent: true },
          formula: 'mismatch when both names present AND neither is a variant of the other',
          output: 0,
        },
        {
          rule: 'RC-PERSONAL-002',
          message: 'Compared the report date of birth against the profile date of birth.',
          inputs: { reportDobPresent: true, profileDobPresent: true },
          formula: 'mismatch when both dates present AND they differ as UTC instants',
          output: 0,
        },
      ],
      engineVersion: ENGINE_VERSION,
    });
  });

  it('messy report → pinned finding list, unchanged means unchanged rules', () => {
    const messy = input({
      reportPersonal: { fullName: 'Pavan Shinde', dateOfBirth: '1990-04-15' },
      profilePersonal: { fullName: 'Pavan Kumar', dateOfBirth: '1990-04-16' },
      accounts: [
        account({ id: 'dup-a' }),
        account({ id: 'dup-b' }),
        account({
          id: 'closed',
          type: 'PERSONAL_LOAN',
          status: 'CLOSED',
          lender: 'Bajaj Finance',
          creditLimitPaise: null,
          closedOn: '2025-06-30',
        }),
      ],
      payments: [
        payment({ accountId: 'closed', dueOn: '2025-07-15' }),
        payment({ accountId: 'dup-a', status: 'ON_TIME', daysLate: 12 }),
      ],
    });
    const result = reportCheck(messy, DEFAULT_RULES);
    expect(rulesOf(result)).toStrictEqual([
      'RC-DUP-001',
      'RC-DPD-001',
      'RC-STAT-002',
      'RC-PERSONAL-001',
      'RC-PERSONAL-002',
    ]);
    expect(result.findings.map((finding) => finding.severity)).toStrictEqual([
      'MEDIUM',
      'HIGH',
      'MEDIUM',
      'LOW',
      'HIGH',
    ]);
    // Pin the whole finding list: any wording or rule change must be deliberate.
    expect(result.findings).toMatchSnapshot();
  });
});
