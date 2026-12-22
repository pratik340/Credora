import type { ProfileAnalysis, UtilizationResult } from '@credora/engine';
import { ENGINE_VERSION } from '@credora/engine';

import type { ProfileRow } from '../profile/types';
import type { ProgressStore } from './store';
import type { CaptureSnapshotOutcome, SnapshotSummary } from './types';

/**
 * Progress service — the business rules for P4 snapshot capture.
 *
 * Policy (locked decisions A2, A4):
 * - At most ONE snapshot per profile per UTC calendar day per engineVersion,
 *   captured on dashboard load. The idempotency itself is enforced inside the
 *   store's transaction; the service just supplies the analysis.
 * - Snapshots are NEVER captured on a DEMO profile: capturing is a write, and
 *   the DEMO firewall's fork is a user-initiated act (editing the sample).
 *   Auto-forking merely because the user loaded a page would silently convert
 *   their demo session into a user-entered profile, so demo exploration
 *   simply records no progress timeline.
 * - A fork starts a FRESH timeline: no snapshot copy ever happens (the store
 *   only writes snapshots for the profile it was given).
 *
 * Every call re-derives ownership from the authenticated userId.
 */

/**
 * Pure mapping: engine outputs → the stored summary. Everything is
 * JSON-safe here — the engine's analysis carries no BigInt, and utilization
 * is a small ratio plus a band label.
 */
export function buildSnapshotSummary(
  analysis: ProfileAnalysis,
  utilizationResult: UtilizationResult,
): SnapshotSummary {
  return {
    engineVersion: analysis.engineVersion,
    available: analysis.available,
    strength: analysis.strength,
    band: analysis.band,
    factors: analysis.factors.map((factor) => ({
      key: factor.key,
      score: factor.score,
      weight: factor.weight,
      excluded: factor.excluded,
      evidence: factor.evidence,
    })),
    trace: analysis.trace,
    dqFindings: analysis.dqFindings,
    utilizationRatio: utilizationResult.aggregateRatio,
    utilizationBand: utilizationResult.band,
  };
}

export type CaptureErrorCode = 'FORBIDDEN';

export type CaptureResult =
  | { ok: true; value: CaptureSnapshotOutcome }
  | { ok: false; code: CaptureErrorCode };

export async function captureDailySnapshot(
  store: ProgressStore,
  userId: string,
  profile: ProfileRow,
  analysis: ProfileAnalysis,
  utilizationResult: UtilizationResult,
  now: Date,
): Promise<CaptureResult> {
  if (profile.userId !== userId) return { ok: false, code: 'FORBIDDEN' };
  if (profile.source === 'DEMO') {
    // Demo firewall: viewing the sample must never fork it, and the sample
    // itself is never written to — so the demo persona has no timeline.
    return { ok: true, value: { created: false, snapshotId: null } };
  }
  const outcome = await store.captureForDay(
    profile.id,
    ENGINE_VERSION,
    buildSnapshotSummary(analysis, utilizationResult),
    now,
  );
  return { ok: true, value: outcome };
}
