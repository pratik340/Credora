import type { TraceEntry } from '@credora/engine';

/**
 * Plain TypeScript types for the P4 progress tracker. They mirror the Prisma
 * ProfileSnapshot model but carry no Prisma imports, so the service, view and
 * UI stay testable without a database client.
 *
 * summaryJson is JSON-safe by construction: the engine's ProfileAnalysis
 * carries only strings, numbers, booleans and nulls (no BigInt reaches it —
 * utilization is a 0..1+ ratio and Profile Strength a 0..100 number), and
 * money never appears in a snapshot.
 */

/** What one snapshot stores — exactly, nothing more. */
export interface SnapshotSummary {
  engineVersion: string;
  available: boolean;
  /** 0–100 Credora Profile Strength; null on the new-to-credit path. */
  strength: number | null;
  band: string | null;
  factors: {
    key: string;
    /** 0..1, or null when the factor was excluded (engine FactorResult). */
    score: number | null;
    weight: number;
    excluded?: string;
    evidence: string;
  }[];
  trace: TraceEntry[];
  /** Data-quality findings aggregated by the analysis. */
  dqFindings: TraceEntry[];
  /** Aggregate utilization as a ratio (0.8 = 80%); null when no usable revolving credit. */
  utilizationRatio: number | null;
  /** The utilization band at capture time (NONE | LOW | MODERATE | HIGH | MAXED). */
  utilizationBand: string | null;
}

export interface SnapshotRecord {
  id: string;
  profileId: string;
  capturedAt: Date;
  engineVersion: string;
  summary: SnapshotSummary;
}

/** The outcome of one race-safe daily capture attempt. */
export interface CaptureSnapshotOutcome {
  /** True when a NEW row was written; false when today's snapshot already exists. */
  created: boolean;
  snapshotId: string | null;
}
