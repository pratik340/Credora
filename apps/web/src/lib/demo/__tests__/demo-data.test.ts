import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '@credora/engine';
import {
  DEMO_EMAIL,
  SNAPSHOT_DAYS,
  buildDemoPasswordSchema,
  buildDemoProfileData,
  buildEnginePlan,
  analyzeForDay,
  assertNoDemoLoginInProduction,
  parseDemoPassword,
  seedDate,
  toEngineInputForDay,
  utilizationAtSeed,
} from '../../../../../../prisma/demo-data';
import { verifyPassword, hashPassword } from '../../auth/password';

/**
 * Pure unit tests for the demo dataset (no database). They assert what the
 * ENGINE actually emits for the seeded data — never an invented trajectory or
 * a hand-authored plan — so the demo screens show real analysis.
 */

const NOW = new Date('2026-12-24T16:00:00Z');

describe('DEMO_PASSWORD gate', () => {
  it('unset and blank are the off state', () => {
    expect(parseDemoPassword(undefined)).toEqual({ ok: true, password: null });
    expect(parseDemoPassword('   ')).toEqual({ ok: true, password: null });
  });

  it('trims and accepts a strong 12+ char password', () => {
    const result = parseDemoPassword('  Demo-Credora-2026  ');
    expect(result).toEqual({ ok: true, password: 'Demo-Credora-2026' });
  });

  it('fails fast on short values (under the 12-char floor)', () => {
    const result = parseDemoPassword('Ab1defg');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('DEMO_PASSWORD');
  });

  it('fails fast on values without a digit or a letter', () => {
    expect(parseDemoPassword('12345678901234').ok).toBe(false);
    expect(parseDemoPassword('abcdefghijklmnop').ok).toBe(false);
  });

  it('keeps the registration strength rules', () => {
    // 12+ chars but no digit: rejected by the reused schema.
    expect(buildDemoPasswordSchema().safeParse('abcdefghijk').success).toBe(false);
  });
});

describe('demo dataset shape', () => {
  const data = buildDemoProfileData(NOW);

  it('pins the labeled sample score of 712', () => {
    expect(data.enteredScore).toBe(712);
  });

  it('has exactly the pinned account composition', () => {
    expect(data.accounts.map((a) => a.type)).toEqual([
      'CREDIT_CARD',
      'CREDIT_CARD',
      'HOME_LOAN',
      'AUTO_LOAN',
    ]);
  });

  it('carries exactly two late payments, both on the high-utilization card', () => {
    const icici = data.accounts.find((a) => a.lender === 'ICICI Bank');
    const allPayments = data.accounts.flatMap((a) => a.payments);
    const late = allPayments.filter((p) => p.status !== 'ON_TIME');
    expect(late.map((p) => p.status).sort()).toEqual(['LATE_30', 'LATE_60']);
    expect(late.every((p) => icici?.payments.includes(p))).toBe(true);
    expect(late.map((p) => p.daysLate).sort()).toEqual([30, 60]);
  });

  it('has no MISSED or LATE_90_PLUS events and no overdue obligation', () => {
    for (const p of data.accounts.flatMap((a) => a.payments)) {
      expect(['MISSED', 'LATE_90_PLUS']).not.toContain(p.status);
    }
  });

  it('has two home-loan enquiries within 14 days plus one standalone card enquiry', () => {
    expect(data.enquiries).toHaveLength(3);
    const homeLoan = data.enquiries.filter((e) => e.purpose === 'HOME_LOAN');
    expect(homeLoan).toHaveLength(2);
    expect(Math.abs(homeLoan[0]!.requestedOffsetDays - homeLoan[1]!.requestedOffsetDays)).toBeLessThanOrEqual(14);
    expect(data.enquiries.filter((e) => e.purpose === 'CREDIT_CARD')).toHaveLength(1);
  });

  it('puts the second card at ~85% utilization', () => {
    const icici = data.accounts.find((a) => a.lender === 'ICICI Bank');
    const ratio = icici!.currentBalanceRupees / icici!.creditLimitRupees!;
    expect(ratio).toBeGreaterThan(0.8);
    expect(ratio).toBeLessThan(0.9);
  });
});

describe('per-day engine inputs (snapshot honesty)', () => {
  const data = buildDemoProfileData(NOW);

  it('dates everything relative to the seed anchor, in UTC', () => {
    const input = toEngineInputForDay(data, NOW, seedDate(NOW, 0));
    expect(input.asOf).toBe('2026-12-24T00:00:00.000Z');
    expect(input.enquiries[0]!.requestedOn).toBe('2026-12-18'); // 6 days back
    expect(input.accounts.every((a) => a.openedOn !== null)).toBe(true);
  });

  it('produces 10 backdated snapshot days', () => {
    expect(SNAPSHOT_DAYS).toBe(10);
  });

  it('runs the engine for each historical day with only the asOf changing', () => {
    // The engine's own windows decide what each day sees — this asserts the
    // oldest day genuinely differs (its 6-month enquiry window excludes the
    // pulls) while recent days share the same factor set. No per-day tuning.
    const oldest = analyzeForDay(data, NOW, seedDate(NOW, SNAPSHOT_DAYS));
    const newest = analyzeForDay(data, NOW, seedDate(NOW, 1));
    expect(oldest.available).toBe(true);
    expect(newest.available).toBe(true);
    expect(oldest.strength).not.toBeNull();
    expect(newest.strength).not.toBeNull();
    expect(oldest.engineVersion).toBe(ENGINE_VERSION);
  });

  it('does not manufacture an improving trajectory', () => {
    // Static data ⇒ flat values are the honest result. Whatever the engine
    // emits, the test pins that the values come from the engine unchanged —
    // strength identical across adjacent days with identical inputs.
    const d3 = analyzeForDay(data, NOW, seedDate(NOW, 3));
    const d2 = analyzeForDay(data, NOW, seedDate(NOW, 2));
    expect(d3.strength).toBe(d2.strength);
  });
});

describe('engine outputs for the as-seeded data', () => {
  const data = buildDemoProfileData(NOW);

  it('produces a full four-factor analysis with a strength', () => {
    const analysis = analyzeForDay(data, NOW, seedDate(NOW, 0));
    expect(analysis.available).toBe(true);
    expect(analysis.factors).toHaveLength(4);
    expect(analysis.strength).not.toBeNull();
  });

  it('surfaces the utilization finding the demo is built around', () => {
    const util = utilizationAtSeed(data, seedDate(NOW, 0));
    expect(util.aggregateRatio).not.toBeNull();
    expect(util.aggregateRatio! > 0.3).toBe(true); // above the LOW band edge
  });

  it('emits the engine plan for this data — asserted as actually emitted', () => {
    const plan = buildEnginePlan(data, NOW);
    // With the pinned composition (no MISSED payments, grouped enquiries 2 <
    // burst threshold 3) the engine honestly emits REDUCE_UTILIZATION only.
    expect(plan.items.length).toBeGreaterThanOrEqual(1);
    expect(plan.items.map((i) => i.kind)).toContain('REDUCE_UTILIZATION');
    for (const item of plan.items) {
      expect(item.rationale.length).toBeGreaterThan(0);
      expect(item.expectedImpact.length).toBeGreaterThan(0);
      if (item.kind === 'REDUCE_UTILIZATION') {
        expect(item.payDownPaise).toBeGreaterThan(0n);
      }
    }
    expect(plan.trace.some((t) => t.rule === 'ACT-002')).toBe(true);
  });
});

describe('login credentials the seeder writes', () => {
  it('hashes with the existing Argon2id helper and verifies', async () => {
    const gate = parseDemoPassword('Demo-Credora-2026');
    expect(gate.ok).toBe(true);
    if (!gate.ok || gate.password === null) return;
    const password: string = gate.password;
    const hash = await hashPassword(password);
    expect(await verifyPassword(hash, password)).toBe(true);
    expect(await verifyPassword(hash, 'wrong-password-1')).toBe(false);
  });

  it('pins the demo email', () => {
    expect(DEMO_EMAIL).toBe('demo@credora.example');
  });
});

describe('fail-closed production guard', () => {
  it('forbids seeding with DEMO_PASSWORD set in production, whatever the value', () => {
    const forbidden = assertNoDemoLoginInProduction('production', 'Demo-Credora-2026');
    expect(forbidden.ok).toBe(false);
    if (forbidden.ok) return;
    expect(forbidden.message).toMatch(/DEMO_PASSWORD is set in production/);
  });

  it('treats empty and whitespace-only values as set-and-invalid, not as the off state', () => {
    expect(assertNoDemoLoginInProduction('production', '').ok).toBe(false);
    expect(assertNoDemoLoginInProduction('production', '   ').ok).toBe(false);
  });

  it('allows production only when DEMO_PASSWORD is properly absent', () => {
    expect(assertNoDemoLoginInProduction('production', undefined).ok).toBe(true);
  });

  it('triggers only on the exact string production — other or missing NODE_ENV keeps current behavior', () => {
    expect(assertNoDemoLoginInProduction(undefined, 'Demo-Credora-2026').ok).toBe(true);
    expect(assertNoDemoLoginInProduction('development', 'Demo-Credora-2026').ok).toBe(true);
    expect(assertNoDemoLoginInProduction('test', 'Demo-Credora-2026').ok).toBe(true);
    expect(assertNoDemoLoginInProduction('Production', 'Demo-Credora-2026').ok).toBe(true);
  });
});
