import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION, type ProfileAnalysis } from '@credora/engine';

import type { AccountRow, ProfileRow } from '../../profile/types';
import { InMemoryProgressStore } from './fake-store';
import { buildSnapshotSummary, captureDailySnapshot } from '../service';
import { toTimelineView } from '../view';
import type { SnapshotRecord, SnapshotSummary } from '../types';

/**
 * Service and view tests for the P4 progress tracker (in-memory store):
 * daily idempotency (locked decision A2), DEMO skip, ownership, summary
 * JSON-safety, and version-safe timeline rendering with no fabricated history.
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
  return {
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
}

const analysis: ProfileAnalysis = {
  available: true,
  strength: 72.5,
  band: 'GOOD',
  factors: [
    { key: 'PAYMENT_HISTORY', score: 0.9, weight: 0.35, evidence: 'mostly on time' },
  ],
  trace: [{ rule: 'PS-001', message: 'composite of weighted factors', output: 72.5 }],
  dqFindings: [],
  engineVersion: ENGINE_VERSION,
};

const utilizationResult = {
  aggregateRatio: 0.8,
  band: 'HIGH' as const,
  perAccount: [],
  worstAccount: null,
  dqFindings: [],
  trace: [],
};

function makeStore() {
  return new InMemoryProgressStore();
}

describe('buildSnapshotSummary (pure mapping)', () => {
  it('produces a JSON-safe summary — round-trips through JSON.stringify/parse unchanged', () => {
    const summary = buildSnapshotSummary(analysis, utilizationResult);
    // BigInt would make JSON.stringify throw; the summary must never carry one.
    expect(() => JSON.stringify(summary)).not.toThrow();
    const roundTripped = JSON.parse(JSON.stringify(summary)) as SnapshotSummary;
    expect(roundTripped).toEqual(summary);
    expect(roundTripped.engineVersion).toBe(ENGINE_VERSION);
    expect(roundTripped.utilizationRatio).toBe(0.8);
    expect(roundTripped.utilizationBand).toBe('HIGH');
  });
});

describe('captureDailySnapshot', () => {
  it('captures once, then is a no-op for the same UTC day and engine version (locked decision A2)', async () => {
    const store = makeStore();
    const profile = seedProfile('profile_1', 'USER_ENTERED');
    const morning = new Date('2026-12-22T09:00:00Z');
    const evening = new Date('2026-12-22T21:30:00Z');

    const first = await captureDailySnapshot(store, USER_ID, profile, analysis, utilizationResult, morning);
    if (!first.ok) throw new Error('expected ok');
    expect(first.value.created).toBe(true);

    const second = await captureDailySnapshot(store, USER_ID, profile, analysis, utilizationResult, evening);
    if (!second.ok) throw new Error('expected ok');
    expect(second.value.created).toBe(false);
    expect(second.value.snapshotId).toBe(first.value.snapshotId);
    expect(store.snapshots.size).toBe(1);
  });

  it('captures again on a NEW engineVersion the same day (rule-set change is a new data point)', async () => {
    const store = makeStore();
    const profile = seedProfile('profile_1', 'USER_ENTERED');
    const now = new Date('2026-12-22T09:00:00Z');

    // An older rule set already recorded a snapshot today. The store keys on
    // the engineVersion the caller passes; the service passes the live
    // ENGINE_VERSION, so the version change is a NEW data point.
    store.snapshots.set('snap_old', {
      id: 'snap_old',
      profileId: 'profile_1',
      capturedAt: now,
      engineVersion: '0.9.0-old',
      summary: { ...buildSnapshotSummary(analysis, utilizationResult), engineVersion: '0.9.0-old' },
    });

    const result = await captureDailySnapshot(store, USER_ID, profile, analysis, utilizationResult, now);
    if (!result.ok) throw new Error('expected ok');
    expect(result.value.created).toBe(true);
    expect(store.snapshots.size).toBe(2);
  });

  it('captures on the NEXT UTC day even for the same engine version', async () => {
    const store = makeStore();
    const profile = seedProfile('profile_1', 'USER_ENTERED');

    const day1 = await captureDailySnapshot(store, USER_ID, profile, analysis, utilizationResult, new Date('2026-12-22T23:59:59Z'));
    const day2 = await captureDailySnapshot(store, USER_ID, profile, analysis, utilizationResult, new Date('2026-12-23T00:00:01Z'));
    if (!day1.ok || !day2.ok) throw new Error('expected ok');
    expect(day1.value.created).toBe(true);
    expect(day2.value.created).toBe(true);
    expect(store.snapshots.size).toBe(2);
  });

  it('NEVER captures on a DEMO profile — viewing the sample must not fork or write it', async () => {
    const store = makeStore();
    const demo = seedProfile('demo_1', 'DEMO');

    const result = await captureDailySnapshot(store, USER_ID, demo, analysis, utilizationResult, new Date());
    if (!result.ok) throw new Error('expected ok');

    expect(result.value).toEqual({ created: false, snapshotId: null });
    expect(store.snapshots.size).toBe(0);
  });

  it('re-derives ownership: another user’s profile is FORBIDDEN and nothing is written', async () => {
    const store = makeStore();
    const profile = seedProfile('profile_1', 'USER_ENTERED');

    const result = await captureDailySnapshot(store, 'user_other', profile, analysis, utilizationResult, new Date());

    expect(result).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(store.snapshots.size).toBe(0);
  });
});

describe('toTimelineView (version-safe rendering)', () => {
  function snapshot(id: string, capturedAt: Date, engineVersion: string, strength: number | null): SnapshotRecord {
    return {
      id,
      profileId: 'profile_1',
      capturedAt,
      engineVersion,
      summary: { ...buildSnapshotSummary(analysis, utilizationResult), engineVersion, strength },
    };
  }

  it('renders an empty state when no snapshots exist — no fabricated history', () => {
    const view = toTimelineView([], ENGINE_VERSION);
    expect(view).toEqual({ state: 'empty' });
  });

  it('groups consecutive same-version snapshots into one segment with exactly the captured points', () => {
    const points = [
      snapshot('s1', new Date('2026-12-20T10:00:00Z'), ENGINE_VERSION, 70),
      snapshot('s2', new Date('2026-12-21T10:00:00Z'), ENGINE_VERSION, 72.5),
      snapshot('s3', new Date('2026-12-22T10:00:00Z'), ENGINE_VERSION, 74),
    ];
    const view = toTimelineView(points, ENGINE_VERSION);
    if (view.state !== 'ready') throw new Error('expected ready');
    expect(view.segments).toHaveLength(1);
    expect(view.segments[0]?.points).toHaveLength(3);
    expect(view.segments[0]?.points.map((point) => point.strength)).toEqual(['70.0', '72.5', '74.0']);
    expect(view.segments[0]?.isCurrentVersion).toBe(true);
    expect(view.boundaries).toHaveLength(0);
  });

  it('annotates a version boundary and marks older segments not comparable', () => {
    const points = [
      snapshot('s1', new Date('2026-12-20T10:00:00Z'), '0.9.0-old', 70),
      snapshot('s2', new Date('2026-12-21T10:00:00Z'), ENGINE_VERSION, 72.5),
    ];
    const view = toTimelineView(points, ENGINE_VERSION);
    if (view.state !== 'ready') throw new Error('expected ready');
    expect(view.segments).toHaveLength(2);
    expect(view.segments[0]?.isCurrentVersion).toBe(false);
    expect(view.segments[1]?.isCurrentVersion).toBe(true);
    expect(view.boundaries).toEqual([{ fromVersion: '0.9.0-old', toVersion: ENGINE_VERSION }]);
  });

  it('renders an unavailable strength as "—", never a fabricated number', () => {
    const points = [snapshot('s1', new Date('2026-12-20T10:00:00Z'), ENGINE_VERSION, null)];
    const view = toTimelineView(points, ENGINE_VERSION);
    if (view.state !== 'ready') throw new Error('expected ready');
    expect(view.segments[0]?.points[0]?.strength).toBe('—');
  });
});
