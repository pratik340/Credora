import type { SnapshotRecord } from './types';

/**
 * Pure mapping: persisted snapshots → the progress timeline view.
 *
 * Version semantics (blueprint P4 acceptance): snapshots produced by
 * different engine versions are NEVER compared as one continuous series.
 * Consecutive same-version runs form segments; a boundary between two
 * versions is rendered as an explicit annotation, and old segments are
 * labeled "not directly comparable" with the current rule set.
 *
 * No history is fabricated or interpolated: the timeline shows exactly the
 * captured points, in capture order, and nothing between them.
 */

export interface TimelinePoint {
  /** ISO instant of capture, for the display edge to format. */
  capturedAt: string;
  /** Formatted Profile Strength ('—' when unavailable — never a fabricated 0). */
  strength: string;
  band: string | null;
  /** Formatted utilization ('not tracked' when no usable revolving credit). */
  utilization: string;
  utilizationBand: string | null;
}

export interface TimelineSegment {
  engineVersion: string;
  /** False for older rule sets — the view annotates them as not comparable. */
  isCurrentVersion: boolean;
  points: TimelinePoint[];
}

/** The boundary note between two segments of different engine versions. */
export interface TimelineBoundary {
  fromVersion: string;
  toVersion: string;
}

export type TimelineView =
  | { state: 'empty' }
  | {
      state: 'ready';
      segments: TimelineSegment[];
      boundaries: TimelineBoundary[];
      currentVersion: string;
    };

function formatStrength(point: SnapshotRecord): string {
  return point.summary.available && point.summary.strength !== null
    ? point.summary.strength.toFixed(1)
    : '—';
}

function formatUtilization(point: SnapshotRecord): string {
  const { utilizationRatio, utilizationBand } = point.summary;
  if (utilizationRatio === null) return 'not tracked';
  const percent = (utilizationRatio * 100).toFixed(1);
  return utilizationBand === null ? `${percent}%` : `${percent}% (${utilizationBand})`;
}

function toTimelinePoint(point: SnapshotRecord): TimelinePoint {
  return {
    capturedAt: point.capturedAt.toISOString(),
    strength: formatStrength(point),
    band: point.summary.band,
    utilization: formatUtilization(point),
    utilizationBand: point.summary.utilizationBand,
  };
}

export function toTimelineView(
  snapshots: readonly SnapshotRecord[],
  currentVersion: string,
): TimelineView {
  if (snapshots.length === 0) return { state: 'empty' };

  const segments: TimelineSegment[] = [];
  for (const snapshot of snapshots) {
    const last = segments[segments.length - 1];
    if (last && last.engineVersion === snapshot.engineVersion) {
      last.points.push(toTimelinePoint(snapshot));
    } else {
      segments.push({
        engineVersion: snapshot.engineVersion,
        isCurrentVersion: snapshot.engineVersion === currentVersion,
        points: [toTimelinePoint(snapshot)],
      });
    }
  }

  const boundaries: TimelineBoundary[] = [];
  for (let i = 1; i < segments.length; i++) {
    const from = segments[i - 1];
    const to = segments[i];
    if (from && to) {
      boundaries.push({ fromVersion: from.engineVersion, toVersion: to.engineVersion });
    }
  }

  return { state: 'ready', segments, boundaries, currentVersion };
}
