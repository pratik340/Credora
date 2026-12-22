import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import type { CaptureSnapshotOutcome, SnapshotRecord, SnapshotSummary } from './types';
import { traceEntriesToJson } from '../json';

/**
 * Persistence boundary for the P4 progress tracker.
 *
 * Immutability is structural: the interface exposes NO update or delete path —
 * a snapshot, once written, is never rewritten, so progress history can never
 * be silently revised. The daily-idempotency invariant (locked decision A2)
 * is enforced at the database level: captureForDay locks the profile row
 * (SELECT … FOR UPDATE), checks for an existing snapshot of the same
 * engineVersion inside the UTC calendar day, and creates only when absent —
 * all in ONE transaction. Racing dashboard loads serialize on the row lock,
 * so at most one snapshot per profile per day per engineVersion survives,
 * without a migration (the same enforcement point the plan store uses,
 * because Prisma has no partial unique index).
 */
export interface ProgressStore {
  /** All of the profile's snapshots, oldest first. */
  findSnapshots(profileId: string): Promise<SnapshotRecord[]>;
  /**
   * Capture at most one snapshot for the given UTC calendar day + engine
   * version. Returns created: false (with the existing row's id) when one
   * already exists — the second caller's analysis is simply not recorded.
   */
  captureForDay(
    profileId: string,
    engineVersion: string,
    summary: SnapshotSummary,
    now: Date,
  ): Promise<CaptureSnapshotOutcome>;
}

/**
 * The start of `date`'s UTC calendar day, as an epoch number. Day identity is
 * UTC-based — deterministic regardless of the server's timezone.
 */
export function utcDayStart(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function toSnapshotRecord(row: {
  id: string;
  profileId: string;
  capturedAt: Date;
  engineVersion: string;
  summaryJson: Prisma.JsonValue;
}): SnapshotRecord {
  return {
    id: row.id,
    profileId: row.profileId,
    capturedAt: row.capturedAt,
    engineVersion: row.engineVersion,
    summary: parseSummary(row.summaryJson),
  };
}

/**
 * Read-side validation of summaryJson. Throws (never guesses) on an
 * unrecognized shape — a corrupted row surfaces as an error state rather than
 * silently dropping points from the timeline.
 */
export function parseSummary(raw: Prisma.JsonValue): SnapshotSummary {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Stored snapshot summary has an unrecognized shape');
  }
  const summary = raw as Record<string, unknown>;
  const {
    engineVersion,
    available,
    strength,
    band,
    factors,
    trace,
    dqFindings,
    utilizationRatio,
    utilizationBand,
  } = summary;
  if (
    typeof engineVersion !== 'string' ||
    typeof available !== 'boolean' ||
    !(strength === null || typeof strength === 'number') ||
    !(band === null || typeof band === 'string') ||
    !Array.isArray(factors) ||
    !Array.isArray(trace) ||
    !Array.isArray(dqFindings) ||
    !(utilizationRatio === null || typeof utilizationRatio === 'number') ||
    !(utilizationBand === null || typeof utilizationBand === 'string')
  ) {
    throw new Error('Stored snapshot summary has an unrecognized shape');
  }
  return {
    engineVersion,
    available,
    strength,
    band,
    factors: factors as SnapshotSummary['factors'],
    trace: trace as SnapshotSummary['trace'],
    dqFindings: dqFindings as SnapshotSummary['dqFindings'],
    utilizationRatio,
    utilizationBand,
  };
}

/** The exact JSON image stored in ProfileSnapshot.summaryJson — nothing more. */
function summaryToJson(summary: SnapshotSummary): Prisma.InputJsonValue {
  return {
    engineVersion: summary.engineVersion,
    available: summary.available,
    strength: summary.strength,
    band: summary.band,
    factors: summary.factors.map((factor) => ({
      key: factor.key,
      score: factor.score,
      weight: factor.weight,
      ...(factor.excluded === undefined ? {} : { excluded: factor.excluded }),
      evidence: factor.evidence,
    })),
    trace: traceEntriesToJson(summary.trace),
    dqFindings: traceEntriesToJson(summary.dqFindings),
    utilizationRatio: summary.utilizationRatio,
    utilizationBand: summary.utilizationBand,
  };
}

export class PrismaProgressStore implements ProgressStore {
  constructor(private readonly prisma: PrismaClient) {}

  async findSnapshots(profileId: string): Promise<SnapshotRecord[]> {
    const rows = await this.prisma.profileSnapshot.findMany({
      where: { profileId },
      orderBy: { capturedAt: 'asc' },
    });
    return rows.map(toSnapshotRecord);
  }

  async captureForDay(
    profileId: string,
    engineVersion: string,
    summary: SnapshotSummary,
    now: Date,
  ): Promise<CaptureSnapshotOutcome> {
    return this.prisma.$transaction(async (tx) => {
      // The row lock serializes racing captures: the second transaction
      // blocks until the first commits, then sees the first's snapshot.
      await tx.$queryRaw`SELECT id FROM "CreditProfile" WHERE id = ${profileId} FOR UPDATE`;

      const dayStart = new Date(utcDayStart(now));
      const dayEnd = new Date(dayStart.getTime() + 86_400_000);
      const existing = await tx.profileSnapshot.findFirst({
        where: { profileId, engineVersion, capturedAt: { gte: dayStart, lt: dayEnd } },
        select: { id: true },
      });
      if (existing) return { created: false, snapshotId: existing.id };

      const created = await tx.profileSnapshot.create({
        data: {
          profileId,
          engineVersion,
          capturedAt: now,
          summaryJson: summaryToJson(summary),
        },
        select: { id: true },
      });
      return { created: true, snapshotId: created.id };
    });
  }
}
