import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '@credora/engine';

import { InMemoryProfileStore } from '../../profile/__tests__/fake-store';
import type { AccountRow, ProfileRow } from '../../profile/types';
import { InMemoryReportCheckStore } from './fake-store';
import { runReportCheck, toEngineReportInput, toStoredFinding } from '../service';
import { sanitizeContext, sanitizeTrace } from '../sanitize';
import type { ReportCheckFormInput } from '../../../schemas/report-check';

/**
 * Service tests for the P4 report checker (in-memory store):
 * correct engine invocation and persistence, findings-only retention
 * (locked decision A3), ownership re-derivation, and DEMO-fork isolation
 * (locked decision A4).
 */

const USER_ID = 'user_1';

function seedProfile(profileId: string, source: ProfileRow['source']): ProfileRow {
  const card: AccountRow = {
    id: 'card_1',
    profileId,
    type: 'CREDIT_CARD',
    lender: 'Sample Bank',
    creditLimitPaise: 1_000_000n,
    currentBalancePaise: 800_000n,
    openedOn: new Date('2022-01-01'),
    tenureMonths: null,
    monthlyEmiPaise: null,
    status: 'ACTIVE',
    statusChangedOn: null,
    payments: [],
  };
  const profile: ProfileRow = {
    id: profileId,
    userId: USER_ID,
    source,
    isCurrent: true,
    score: 720,
    scoreBand: 'GOOD',
    isThinFile: false,
    monthlyIncomePaise: null,
    createdAt: new Date('2026-12-01'),
    accounts: [card],
    enquiries: [],
  };
  return profile;
}

function makeStores() {
  const profiles = new InMemoryProfileStore();
  const store = new InMemoryReportCheckStore(profiles);
  return { profiles, store };
}

/** Two accounts with the same lender, type and limit — RC-DUP-001 fires. */
const duplicateInput: ReportCheckFormInput = {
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
    {
      id: 'A2',
      type: 'CREDIT_CARD',
      status: 'ACTIVE',
      lender: 'hdfc bank',
      creditLimit: '150000.00',
      currentBalance: '45000',
      openedOn: '2022-03-10',
      closedOn: null,
    },
  ],
  payments: [
    { accountId: 'A1', dueOn: '2026-11-05', status: 'LATE_30', daysLate: '45' },
    { accountId: 'A2', dueOn: '2026-11-10', status: 'ON_TIME', daysLate: '-5' },
  ],
};

/**
 * Input that fires the personal-detail rules: conflicting name and DOB
 * between report and profile, plus a lender-named duplicate pair.
 */
const conflictingInput: ReportCheckFormInput = {
  reportFullName: 'Pavan Shinde',
  reportDateOfBirth: '1990-05-15',
  profileFullName: 'Pratik Shinde',
  profileDateOfBirth: '1991-01-20',
  accounts: duplicateInput.accounts,
  payments: duplicateInput.payments,
};

describe('toEngineReportInput (pure adapter)', () => {
  it('converts rupee strings to BigInt paise and keeps nulls as missing data', () => {
    const engineInput = toEngineReportInput({
      ...duplicateInput,
      accounts: [
        { ...duplicateInput.accounts[0]!, creditLimit: '1500.50', currentBalance: null },
      ],
    });
    expect(engineInput.accounts[0]?.creditLimitPaise).toBe(150050n);
    expect(engineInput.accounts[0]?.currentBalancePaise).toBeNull();
  });

  it('passes deliberately inconsistent days-past-due through as numbers for the engine to flag', () => {
    const engineInput = toEngineReportInput(duplicateInput);
    expect(engineInput.payments[0]?.daysLate).toBe(45);
    expect(engineInput.payments[1]?.daysLate).toBe(-5);
  });
});

describe('sanitizeContext / sanitizeTrace (persistence boundary)', () => {
  it('fails closed: an unknown rule persists an empty context', () => {
    const finding = {
      rule: 'RC-FUTURE-999',
      kind: 'OBSERVED_INCONSISTENCY',
      category: 'PERSONAL_DETAILS',
      severity: 'LOW',
      message: 'A future rule.',
      locator: { section: 'PERSONAL_DETAILS' },
      context: { reportFullName: 'Leak Me' },
      // Deliberately invalid rule id — the cast through unknown is the test's
      // point: the sanitizer must fail closed on a rule it has never seen.
    } as unknown as Parameters<typeof sanitizeContext>[0];
    expect(sanitizeContext(finding)).toEqual({});
  });

  it('strips string values from trace inputs — a future rule sampling a user value cannot leak through the trace', () => {
    const sanitized = sanitizeTrace([
      {
        rule: 'RC-FUTURE-999',
        message: 'Checked something.',
        inputs: { sampledName: 'Pavan Shinde', accountCount: 2, reportNamePresent: true, nothing: null },
        formula: 'future formula',
        output: 1,
      },
    ]);
    expect(sanitized[0]!.inputs).toEqual({ accountCount: 2, reportNamePresent: true, nothing: null });
    expect(sanitized[0]!.formula).toBe('future formula');
    expect(sanitized[0]!.output).toBe(1);
  });

  it('keeps the in-memory engine result untouched — only the persisted payload is sanitized', () => {
    const finding = {
      rule: 'RC-PERSONAL-001',
      kind: 'OBSERVED_INCONSISTENCY',
      category: 'PERSONAL_DETAILS',
      severity: 'LOW',
      message: 'Names differ.',
      locator: { section: 'PERSONAL_DETAILS', field: 'fullName' },
      context: { reportFullName: 'Pavan Shinde', profileFullName: 'Pratik Shinde' },
    } as Parameters<typeof toStoredFinding>[0];
    // The engine finding itself still carries the values for the response.
    expect(finding.context['reportFullName']).toBe('Pavan Shinde');
    // The persisted shape does not.
    expect(toStoredFinding(finding).context['reportFullName']).toBeUndefined();
  });
});

describe('runReportCheck', () => {
  it('persists exactly the engine result and reports the finding count', async () => {
    const { profiles, store } = makeStores();
    profiles.profiles.set('profile_1', seedProfile('profile_1', 'USER_ENTERED'));

    const result = await runReportCheck(store, USER_ID, profiles.profiles.get('profile_1')!, duplicateInput, new Date('2026-12-22T10:00:00Z'));
    if (!result.ok) throw new Error('expected ok');

    expect(result.value.forked).toBe(false);
    expect(result.value.result.engineVersion).toBe(ENGINE_VERSION);
    // The engine produced the expected rules for this input.
    const rules = result.value.result.findings.map((finding) => finding.rule);
    expect(rules).toContain('RC-DUP-001');
    expect(rules).toContain('RC-DPD-001'); // LATE_30 with daysLate 45
    expect(rules).toContain('RC-DPD-002'); // daysLate -5

    const stored = await store.findLatest('profile_1');
    expect(stored).not.toBeNull();
    expect(stored!.payload.engineVersion).toBe(ENGINE_VERSION);
    expect(stored!.payload.findings).toHaveLength(result.value.result.findings.length);
  });

  it('persists FINDINGS ONLY — the payload carries no raw report details (locked decision A3)', async () => {
    const { profiles, store } = makeStores();
    profiles.profiles.set('profile_1', seedProfile('profile_1', 'USER_ENTERED'));

    await runReportCheck(store, USER_ID, profiles.profiles.get('profile_1')!, duplicateInput, new Date('2026-12-22T10:00:00Z'));

    const stored = await store.findLatest('profile_1');
    expect(stored).not.toBeNull();
    const raw = stored!.payload as unknown as Record<string, unknown>;
    // Exactly three top-level keys: nothing else (no accounts, payments,
    // reportPersonal, profilePersonal…) survives into the record.
    expect(Object.keys(raw).sort()).toEqual(['engineVersion', 'findings', 'trace']);
    for (const finding of stored!.payload.findings) {
      expect(Object.keys(finding).sort()).toEqual(
        ['category', 'context', 'kind', 'locator', 'message', 'rule', 'severity'].sort(),
      );
    }
    // Money inside findings travels as base-10 strings, never numbers.
    const dupFinding = stored!.payload.findings.find((finding) => finding.rule === 'RC-DUP-001');
    expect(dupFinding).toBeDefined();
    expect(dupFinding!.context['creditLimitPaise']).toBe('15000000');
  });

  it('persists NO identifying values — names, DOBs, and lender names are absent from the serialized payload, directly and via trace or nested context (locked decision A3)', async () => {
    const { profiles, store } = makeStores();
    profiles.profiles.set('profile_1', seedProfile('profile_1', 'USER_ENTERED'));

    await runReportCheck(store, USER_ID, profiles.profiles.get('profile_1')!, conflictingInput, new Date('2026-12-22T10:00:00Z'));

    const stored = await store.findLatest('profile_1');
    expect(stored).not.toBeNull();
    // Serialize the EXACT persisted payload — the same JSON.stringify the
    // Prisma Json column receives — and assert no identifying value survives
    // anywhere in it, at any nesting depth.
    const serialized = JSON.stringify(stored!.payload);
    for (const secret of ['Pavan Shinde', 'Pratik Shinde', '1990-05-15', '1991-01-20', 'HDFC Bank', 'hdfc bank']) {
      expect(serialized).not.toContain(secret);
    }
    // The personal-detail findings persist relationship metadata, not values.
    const nameFinding = stored!.payload.findings.find((finding) => finding.rule === 'RC-PERSONAL-001');
    expect(nameFinding).toBeDefined();
    expect(nameFinding!.context).toEqual({ namesDiffer: true, profileNamePresent: true, reportNamePresent: true });
    const dobFinding = stored!.payload.findings.find((finding) => finding.rule === 'RC-PERSONAL-002');
    expect(dobFinding).toBeDefined();
    expect(dobFinding!.context).toEqual({ datesDiffer: true, profileDateOfBirthPresent: true, reportDateOfBirthPresent: true });
    // The duplicate finding keeps its safe reference metadata, minus the lender.
    const dupFinding = stored!.payload.findings.find((finding) => finding.rule === 'RC-DUP-001');
    expect(dupFinding).toBeDefined();
    expect(dupFinding!.context).toEqual({ creditLimitPaise: '15000000', firstAccountId: 'A1', secondAccountId: 'A2', type: 'CREDIT_CARD' });
    // Trace inputs carry no strings — structurally incapable of holding a user value.
    for (const entry of stored!.payload.trace) {
      for (const value of Object.values(entry.inputs ?? {})) {
        expect(typeof value).not.toBe('string');
      }
    }
    // Rule ids, severity, message, and locator survive for the UI.
    expect(nameFinding!.severity).toBe('LOW');
    expect(dobFinding!.severity).toBe('HIGH');
    expect(dobFinding!.locator).toEqual({ field: 'dateOfBirth', section: 'PERSONAL_DETAILS' });
    expect(dupFinding!.locator).toEqual({ accountId: 'A1', relatedAccountIds: ['A2'], section: 'ACCOUNTS' });
  });

  it('re-derives ownership: another user’s profile is FORBIDDEN and nothing is written', async () => {
    const { profiles, store } = makeStores();
    profiles.profiles.set('profile_1', seedProfile('profile_1', 'USER_ENTERED'));

    const result = await runReportCheck(store, 'user_other', profiles.profiles.get('profile_1')!, duplicateInput, new Date());

    expect(result).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(store.checks.size).toBe(0);
  });

  it('on a DEMO profile the findings land on a fresh USER_ENTERED fork and the original stays untouched (locked decision A4)', async () => {
    const { profiles, store } = makeStores();
    profiles.profiles.set('demo_1', seedProfile('demo_1', 'DEMO'));

    const result = await runReportCheck(store, USER_ID, profiles.profiles.get('demo_1')!, duplicateInput, new Date('2026-12-22T10:00:00Z'));
    if (!result.ok) throw new Error('expected ok');

    expect(result.value.forked).toBe(true);
    // The findings attach to the fork, never the DEMO original.
    expect(await store.findLatest('demo_1')).toBeNull();
    const forked = await store.findLatest(result.value.profileId);
    expect(forked).not.toBeNull();
    // The fork is a USER_ENTERED current profile; the original's content
    // (source, isCurrent) is unchanged apart from the isCurrent pointer.
    const forkProfile = await profiles.findProfile(result.value.profileId);
    expect(forkProfile?.source).toBe('USER_ENTERED');
    expect(forkProfile?.isCurrent).toBe(true);
    const original = await profiles.findProfile('demo_1');
    expect(original?.source).toBe('DEMO');
    expect(original?.isCurrent).toBe(false);
  });
});
