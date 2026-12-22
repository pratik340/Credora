import type { CaptureSnapshotOutcome, SnapshotRecord, SnapshotSummary } from '../types';
import type { ProgressStore } from '../store';
import { utcDayStart } from '../store';

/**
 * In-memory ProgressStore mirroring the PrismaProgressStore's semantics:
 * daily idempotency keyed on (profileId, engineVersion, UTC day), create-only
 * (no update path — snapshots are immutable), and append-order reads. The
 * genuine concurrent-transaction guarantee is proven against real PostgreSQL
 * in the integration suite.
 */
export class InMemoryProgressStore implements ProgressStore {
  snapshots = new Map<string, SnapshotRecord>();
  private nextId = 1;

  private id(): string {
    return `snap_row_${this.nextId++}`;
  }

  async findSnapshots(profileId: string): Promise<SnapshotRecord[]> {
    return [...this.snapshots.values()]
      .filter((snapshot) => snapshot.profileId === profileId)
      .sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());
  }

  async captureForDay(
    profileId: string,
    engineVersion: string,
    summary: SnapshotSummary,
    now: Date,
  ): Promise<CaptureSnapshotOutcome> {
    const dayStart = utcDayStart(now);
    const dayEnd = dayStart + 86_400_000;
    const existing = [...this.snapshots.values()].find(
      (snapshot) =>
        snapshot.profileId === profileId &&
        snapshot.engineVersion === engineVersion &&
        snapshot.capturedAt.getTime() >= dayStart &&
        snapshot.capturedAt.getTime() < dayEnd,
    );
    if (existing) return { created: false, snapshotId: existing.id };

    const id = this.id();
    this.snapshots.set(id, {
      id,
      profileId,
      capturedAt: now,
      engineVersion,
      summary: structuredClone(summary),
    });
    return { created: true, snapshotId: id };
  }
}
